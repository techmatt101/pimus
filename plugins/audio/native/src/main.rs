#[cfg(windows)]
mod apps;
#[cfg(windows)]
mod audio;
#[cfg(windows)]
mod outputs;

#[cfg(windows)]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let request = serde_json::from_reader(std::io::stdin().lock())?;
    let response = audio::handle(request)?;
    serde_json::to_writer(std::io::stdout().lock(), &response)?;
    Ok(())
}

// Other systems get a helper that reports no audio, so the tile says it is unavailable.
#[cfg(not(windows))]
fn main() {
    println!("null");
}
