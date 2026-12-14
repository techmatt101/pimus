fn main() {
    // Plugin helpers the app ships are built into this folder by the
    // beforeBuildCommand; a bare cargo build or test still needs it to exist.
    std::fs::create_dir_all("../../../plugins/dist/companion-tools")
        .expect("create the bundled plugin helper folder");
    tauri_build::build()
}
