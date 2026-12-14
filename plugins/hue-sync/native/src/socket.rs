use std::{
    error::Error,
    io::{ErrorKind, Read, Write},
    net::{SocketAddr, TcpStream},
    time::{Duration, Instant},
};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

const MAX_MESSAGE: usize = 64 * 1024;

/// The client half of RFC 6455, only as much as Hue Sync's local control server needs.
pub struct Socket {
    stream: TcpStream,
    buffer: Vec<u8>,
}

pub enum Connect {
    Refused,
    Open(Socket),
}

impl Socket {
    pub fn connect(port: u16, timeout: Duration) -> Result<Connect> {
        let address = SocketAddr::from(([127, 0, 0, 1], port));
        let mut stream = match TcpStream::connect_timeout(&address, timeout) {
            Ok(stream) => stream,
            // Windows retries a refused loopback connection for about two seconds before it says so.
            Err(error) if matches!(error.kind(), ErrorKind::ConnectionRefused | ErrorKind::TimedOut) => {
                return Ok(Connect::Refused)
            }
            Err(error) => return Err(error.into()),
        };
        stream.set_nodelay(true)?;
        stream.set_read_timeout(Some(timeout))?;
        stream.set_write_timeout(Some(timeout))?;
        write!(
            stream,
            "GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\
             Sec-WebSocket-Key: {}\r\nSec-WebSocket-Version: 13\r\n\r\n",
            base64(&nonce())
        )?;
        let mut socket = Socket { stream, buffer: Vec::new() };
        let end = loop {
            if let Some(end) = socket.buffer.windows(4).position(|window| window == b"\r\n\r\n") {
                break end + 4;
            }
            if socket.buffer.len() > 8192 {
                return Err("Hue Sync sent an oversized handshake.".into());
            }
            socket.fill()?;
        };
        let head = String::from_utf8_lossy(&socket.buffer[..end]).into_owned();
        if !head.starts_with("HTTP/1.1 101") {
            return Err("Hue Sync refused the WebSocket upgrade.".into());
        }
        socket.buffer.drain(..end);
        Ok(Connect::Open(socket))
    }

    pub fn send(&mut self, text: &str) -> Result<()> {
        let payload = text.as_bytes();
        let mut frame = vec![0x81];
        match payload.len() {
            length @ 0..=125 => frame.push(0x80 | length as u8),
            length @ 126..=0xffff => {
                frame.push(0x80 | 126);
                frame.extend_from_slice(&(length as u16).to_be_bytes());
            }
            length => {
                frame.push(0x80 | 127);
                frame.extend_from_slice(&(length as u64).to_be_bytes());
            }
        }
        let mask = nonce();
        frame.extend_from_slice(&mask[..4]);
        frame.extend(payload.iter().enumerate().map(|(index, byte)| byte ^ mask[index % 4]));
        self.stream.write_all(&frame)?;
        Ok(())
    }

    /// The next text message, or None once the deadline passes or the server closes.
    pub fn receive(&mut self, deadline: Instant) -> Result<Option<String>> {
        let mut message = Vec::new();
        loop {
            let Some((fin, opcode, payload)) = self.frame(deadline)? else { return Ok(None) };
            match opcode {
                0x0 | 0x1 => {
                    message.extend_from_slice(&payload);
                    if message.len() > MAX_MESSAGE {
                        return Err("Hue Sync sent an oversized message.".into());
                    }
                    if fin {
                        return Ok(Some(String::from_utf8(message)?));
                    }
                }
                0x8 => return Ok(None),
                _ => {}
            }
        }
    }

    pub fn close(mut self) {
        let mask = nonce();
        let _ = self.stream.write_all(&[0x88, 0x80, mask[0], mask[1], mask[2], mask[3]]);
    }

    fn frame(&mut self, deadline: Instant) -> Result<Option<(bool, u8, Vec<u8>)>> {
        if !self.wait(2, deadline)? {
            return Ok(None);
        }
        let fin = self.buffer[0] & 0x80 != 0;
        let opcode = self.buffer[0] & 0x0f;
        let masked = self.buffer[1] & 0x80 != 0;
        let (length, mut start) = match self.buffer[1] & 0x7f {
            126 => {
                if !self.wait(4, deadline)? {
                    return Ok(None);
                }
                (u16::from_be_bytes([self.buffer[2], self.buffer[3]]) as usize, 4)
            }
            127 => {
                if !self.wait(10, deadline)? {
                    return Ok(None);
                }
                let mut bytes = [0; 8];
                bytes.copy_from_slice(&self.buffer[2..10]);
                (usize::try_from(u64::from_be_bytes(bytes))?, 10)
            }
            length => (length as usize, 2),
        };
        if length > MAX_MESSAGE {
            return Err("Hue Sync sent an oversized frame.".into());
        }
        let mut mask = [0; 4];
        if masked {
            if !self.wait(start + 4, deadline)? {
                return Ok(None);
            }
            mask.copy_from_slice(&self.buffer[start..start + 4]);
            start += 4;
        }
        if !self.wait(start + length, deadline)? {
            return Ok(None);
        }
        let mut payload: Vec<u8> = self.buffer.drain(..start + length).skip(start).collect();
        if masked {
            payload.iter_mut().enumerate().for_each(|(index, byte)| *byte ^= mask[index % 4]);
        }
        Ok(Some((fin, opcode, payload)))
    }

    fn wait(&mut self, length: usize, deadline: Instant) -> Result<bool> {
        while self.buffer.len() < length {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Ok(false);
            }
            self.stream.set_read_timeout(Some(left))?;
            match self.fill() {
                Ok(0) => return Ok(false),
                Ok(_) => {}
                Err(error) => match error.downcast_ref::<std::io::Error>() {
                    Some(io) if matches!(io.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                        return Ok(false)
                    }
                    _ => return Err(error),
                },
            }
        }
        Ok(true)
    }

    fn fill(&mut self) -> Result<usize> {
        let mut chunk = [0; 4096];
        let read = self.stream.read(&mut chunk)?;
        self.buffer.extend_from_slice(&chunk[..read]);
        Ok(read)
    }
}

fn nonce() -> [u8; 16] {
    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or_default()
        ^ (std::process::id() as u128) << 64;
    let mut state = seed as u64 ^ (seed >> 64) as u64 | 1;
    let mut bytes = [0; 16];
    for byte in &mut bytes {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        *byte = state as u8;
    }
    bytes
}

fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut text = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let value = chunk.iter().enumerate().fold(0u32, |value, (index, byte)| value | (*byte as u32) << (16 - index * 8));
        for index in 0..4 {
            text.push(if index <= chunk.len() {
                ALPHABET[(value >> (18 - index * 6)) as usize & 63] as char
            } else {
                '='
            });
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn encodes_base64_with_padding() {
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(&[0; 16]).len(), 24);
    }

    #[test]
    fn reads_a_message_that_arrives_with_the_handshake_and_sends_masked_text() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut chunk = [0; 1024];
            while !request.windows(4).any(|window| window == b"\r\n\r\n") {
                let read = stream.read(&mut chunk).unwrap();
                request.extend_from_slice(&chunk[..read]);
            }
            let state = br#"{"event":"app_state_update"}"#;
            let mut reply = b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n".to_vec();
            reply.extend_from_slice(&[0x81, state.len() as u8]);
            reply.extend_from_slice(state);
            stream.write_all(&reply).unwrap();
            let mut head = [0; 6];
            stream.read_exact(&mut head).unwrap();
            assert_eq!(head[0], 0x81);
            let mut payload = vec![0; (head[1] & 0x7f) as usize];
            stream.read_exact(&mut payload).unwrap();
            payload.iter_mut().enumerate().for_each(|(index, byte)| *byte ^= head[2 + index % 4]);
            payload
        });
        let Connect::Open(mut socket) = Socket::connect(port, Duration::from_secs(2)).unwrap() else {
            panic!("refused")
        };
        let message = socket.receive(Instant::now() + Duration::from_secs(2)).unwrap();
        assert_eq!(message.as_deref(), Some(r#"{"event":"app_state_update"}"#));
        socket.send(r#"{"command":"stop_sync"}"#).unwrap();
        assert_eq!(server.join().unwrap(), br#"{"command":"stop_sync"}"#);
    }
}
