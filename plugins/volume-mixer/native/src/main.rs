#[cfg(windows)]
mod mixer;

#[cfg(windows)]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let request = serde_json::from_reader(std::io::stdin().lock())?;
    let response = mixer::handle(request)?;
    serde_json::to_writer(std::io::stdout().lock(), &response)?;
    Ok(())
}

#[cfg(not(windows))]
fn main() {
    eprintln!("Volume Mixer requires Windows.");
    std::process::exit(1);
}
