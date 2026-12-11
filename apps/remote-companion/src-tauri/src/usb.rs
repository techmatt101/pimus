use serde::Serialize;
use serialport::{SerialPort, SerialPortType};
use std::{
    io::ErrorKind,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError, SyncSender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{ipc::Channel, State};

const VENDOR: u16 = 0x1d6b;
const PRODUCT: u16 = 0x0104;
const MAX_REQUEST_BYTES: usize = 576 * 1024;
const MAX_REPLY_BYTES: usize = 4096;
const HEARTBEAT: Duration = Duration::from_secs(2);
const TIMEOUT: Duration = Duration::from_secs(8);
const QUEUED_MESSAGES: usize = 64;

#[derive(Default)]
pub struct Connection(Mutex<Option<Link>>);

struct Link {
    id: u32,
    outgoing: SyncSender<String>,
}

#[derive(Serialize, Clone)]
#[serde(tag = "type", content = "data", rename_all = "snake_case")]
pub enum UsbEvent {
    Line(String),
    Closed(String),
}

#[tauri::command]
pub fn ports() -> Result<Vec<String>, String> {
    let mut ports = serialport::available_ports()
        .map_err(|error| error.to_string())?
        .into_iter()
        .filter(|port| {
            matches!(&port.port_type, SerialPortType::UsbPort(info)
                if info.vid == VENDOR && info.pid == PRODUCT)
        })
        .map(|port| port.port_name)
        .collect::<Vec<_>>();
    ports.sort();
    Ok(ports)
}

#[tauri::command]
pub async fn connect(
    state: State<'_, Connection>,
    id: u32,
    port: String,
    events: Channel<UsbEvent>,
) -> Result<(), String> {
    let mut current = state.0.lock().map_err(|error| error.to_string())?;
    if !ports()?.contains(&port) {
        return Err("Pimus USB serial port is unavailable.".into());
    }
    current.take();
    let mut reader = serialport::new(port, 115200)
        .timeout(Duration::from_millis(100))
        .dtr_on_open(true)
        .open()
        .map_err(|error| error.to_string())?;
    reader
        .clear(serialport::ClearBuffer::All)
        .map_err(|error| error.to_string())?;
    let mut writer = reader.try_clone().map_err(|error| error.to_string())?;
    let (outgoing, incoming) = mpsc::sync_channel(QUEUED_MESSAGES);
    let ended = Arc::new(AtomicBool::new(false));
    let finish = {
        let ended = ended.clone();
        let events = events.clone();
        move |result: std::io::Result<()>| {
            if ended.swap(true, Ordering::SeqCst) {
                return;
            }
            if let Err(error) = result {
                let _ = events.send(UsbEvent::Closed(error.to_string()));
            }
        }
    };
    let finish_write = finish.clone();
    let write_ended = ended.clone();
    thread::Builder::new()
        .name("pimus-usb-write".into())
        .spawn(move || finish_write(write(&mut *writer, &incoming, &write_ended)))
        .map_err(|error| error.to_string())?;
    thread::Builder::new()
        .name("pimus-usb-read".into())
        .spawn(move || finish(read(&mut *reader, &events, &ended)))
        .map_err(|error| error.to_string())?;
    *current = Some(Link { id, outgoing });
    Ok(())
}

#[tauri::command]
pub fn disconnect(state: State<'_, Connection>, id: u32) -> Result<(), String> {
    let mut current = state.0.lock().map_err(|error| error.to_string())?;
    if current.as_ref().is_some_and(|link| link.id == id) {
        current.take();
    }
    Ok(())
}

#[tauri::command]
pub fn send(state: State<'_, Connection>, id: u32, line: String) -> Result<(), String> {
    if line.len() > MAX_REQUEST_BYTES || line.contains('\n') {
        return Err("Invalid USB message.".into());
    }
    let current = state.0.lock().map_err(|error| error.to_string())?;
    let link = current
        .as_ref()
        .filter(|link| link.id == id)
        .ok_or("No USB connection.")?;
    link.outgoing
        .try_send(line)
        .map_err(|error| error.to_string())
}

// Writes have their own thread: a reader blocked in its timeout would otherwise hold every queued frame back.
fn write(
    device: &mut dyn SerialPort,
    incoming: &Receiver<String>,
    ended: &AtomicBool,
) -> std::io::Result<()> {
    // End a partial frame left by the previous host before sending hello.
    device.write_all(b"\n")?;
    let mut last_ping = Instant::now();
    while !ended.load(Ordering::SeqCst) {
        match incoming.recv_timeout(HEARTBEAT.saturating_sub(last_ping.elapsed())) {
            Ok(message) => {
                for chunk in message.as_bytes().chunks(4096) {
                    device.write_all(chunk)?;
                }
                device.write_all(b"\n")?;
            }
            Err(RecvTimeoutError::Disconnected) => return Ok(()),
            Err(RecvTimeoutError::Timeout) => {}
        }
        // Pimus counts only pings as proof of life, however busy the link.
        if last_ping.elapsed() >= HEARTBEAT {
            device.write_all(b"{\"type\":\"ping\"}\n")?;
            last_ping = Instant::now();
        }
    }
    Ok(())
}

fn read(
    device: &mut dyn SerialPort,
    events: &Channel<UsbEvent>,
    ended: &AtomicBool,
) -> std::io::Result<()> {
    let mut last_reply = Instant::now();
    let mut input = [0; 1024];
    let mut line = Vec::new();
    let mut discarding = false;
    while !ended.load(Ordering::SeqCst) {
        if last_reply.elapsed() >= TIMEOUT {
            return Err(std::io::Error::new(
                ErrorKind::TimedOut,
                "Pimus stopped responding.",
            ));
        }
        match device.read(&mut input) {
            Ok(count) => {
                for &byte in &input[..count] {
                    if byte == b'\n' {
                        if !discarding && !line.is_empty() {
                            let payload = String::from_utf8_lossy(&line).into_owned();
                            last_reply = Instant::now();
                            if payload != "{\"type\":\"pong\"}"
                                && events.send(UsbEvent::Line(payload)).is_err()
                            {
                                return Ok(());
                            }
                        }
                        line.clear();
                        discarding = false;
                    } else if line.len() == MAX_REPLY_BYTES {
                        discarding = true;
                    } else if !discarding {
                        line.push(byte);
                    }
                }
            }
            Err(error) if matches!(error.kind(), ErrorKind::TimedOut | ErrorKind::Interrupted) => {}
            Err(error) => return Err(error),
        }
    }
    Ok(())
}
