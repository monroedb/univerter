//! Files handed to the app by macOS: dropped on the Dock icon, "Open With → Univerter", or File → Open… (⌘O)
//! (docs/desktop-plan.md, section 5.4). They wait here until the page takes them (src/desktop.js), so files sent
//! while the app is still starting aren't lost. A dropped folder is opened recursively, keeping its structure as the
//! website does for folder drops ("photos/2024/a.jpg").
//!
//! The page only ever gets a number per file, never a path. Bytes are read only for files handed over this way, and
//! "Save next to originals" may write only into the folder of such a file.
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use objc2::MainThreadMarker;
use objc2_app_kit::{NSModalResponseOK, NSOpenPanel};
use objc2_foundation::NSString;
use serde::Serialize;
use tauri::{ipc::Response, AppHandle, Manager, State};

use crate::files::Files;

#[derive(Default)]
pub struct Opened {
	next: AtomicU32,
	files: Mutex<HashMap<u32, PathBuf>>,
	pending: Mutex<Vec<OpenedFile>>,
}

#[derive(Serialize, Clone)]
pub struct OpenedFile {
	token: u32,
	name: String,
	/// "photos/2024/a.jpg" for files inside an opened folder, "" for files opened on their own.
	relative_path: String,
	last_modified: f64,
}

const MAX_FOLDER_FILES: usize = 10_000;

fn hidden(path: &Path) -> bool {
	path.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.'))
}

/// Every non-hidden file under `dir`, sorted, as (path, relative path starting with the folder's own name).
fn walk(dir: &Path, base: &Path, out: &mut Vec<(PathBuf, String)>) {
	let Ok(entries) = std::fs::read_dir(dir) else { return };
	let mut paths: Vec<PathBuf> = entries.filter_map(|e| e.ok().map(|e| e.path())).filter(|p| !hidden(p)).collect();
	paths.sort();
	for p in paths {
		if out.len() >= MAX_FOLDER_FILES {
			return;
		}
		// symlink_metadata: never follow links out of the opened folder.
		match std::fs::symlink_metadata(&p) {
			Ok(m) if m.is_dir() => walk(&p, base, out),
			Ok(m) if m.is_file() => {
				let rel = p.strip_prefix(base).unwrap_or(&p).to_string_lossy().replace('\\', "/");
				out.push((p, rel));
			}
			_ => {}
		}
	}
}

impl Opened {
	/// Queue files and folders, then tell the page (if it's there) to take them.
	pub fn add(&self, app: &AppHandle, paths: Vec<PathBuf>) {
		let mut found = vec![];
		for path in paths {
			if path.is_dir() {
				let base = path.parent().unwrap_or(&path).to_path_buf();
				walk(&path, &base, &mut found);
			} else if path.is_file() {
				found.push((path, String::new()));
			}
		}
		if found.is_empty() {
			return;
		}
		{
			let mut files = self.files.lock().unwrap();
			let mut pending = self.pending.lock().unwrap();
			for (path, relative_path) in found {
				let token = self.next.fetch_add(1, Ordering::Relaxed) + 1;
				let last_modified = std::fs::metadata(&path)
					.and_then(|m| m.modified())
					.ok()
					.and_then(|t| t.duration_since(UNIX_EPOCH).ok())
					.map_or(0.0, |d| d.as_millis() as f64);
				let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
				pending.push(OpenedFile { token, name, relative_path, last_modified });
				files.insert(token, path);
			}
		}
		if let Some(window) = app.get_webview_window("main") {
			let _ = window.unminimize();
			let _ = window.set_focus();
			let _ = window.eval("window.__univerterDesktop && window.__univerterDesktop.pullOpened()");
		}
	}
}

/// File → Open… (⌘O): files and folders. Called from the menu handler, on the main thread.
pub fn open_panel(app: &AppHandle) {
	let Some(mtm) = MainThreadMarker::new() else { return };
	let panel = NSOpenPanel::openPanel(mtm);
	panel.setCanChooseFiles(true);
	panel.setCanChooseDirectories(true);
	panel.setAllowsMultipleSelection(true);
	panel.setPrompt(Some(&NSString::from_str("Add")));
	panel.setMessage(Some(&NSString::from_str("Choose files or folders to convert.")));
	if panel.runModal() != NSModalResponseOK {
		return;
	}
	let paths = panel.URLs().iter().filter_map(|u| u.path()).map(|p| PathBuf::from(p.to_string())).collect();
	app.state::<Opened>().add(app, paths);
}

/// The files waiting for the page (and forget the waiting list).
#[tauri::command]
pub fn take_opened_files(opened: State<'_, Opened>) -> Vec<OpenedFile> {
	std::mem::take(&mut *opened.pending.lock().unwrap())
}

/// The bytes of a file handed to the app, as an ArrayBuffer in the page.
#[tauri::command]
pub async fn read_opened_file(opened: State<'_, Opened>, token: u32) -> Result<Response, String> {
	let path = opened.files.lock().unwrap().get(&token).cloned().ok_or("That file is no longer available.")?;
	tauri::async_runtime::spawn_blocking(move || std::fs::read(&path).map(Response::new).map_err(|e| e.to_string()))
		.await
		.map_err(|e| e.to_string())?
}

/// "Save next to originals": the folder that holds a file handed to the app, as a writable folder for src/files.rs.
/// For a file inside an opened folder this is its own subfolder, so outputs land beside each original.
#[tauri::command]
pub fn source_folder(opened: State<'_, Opened>, files: State<'_, Files>, token: u32) -> Result<crate::files::Picked, String> {
	let path = opened.files.lock().unwrap().get(&token).cloned().ok_or("That file is no longer available.")?;
	let dir = path.parent().ok_or("That file has no folder.")?;
	Ok(files.add_root(dir.to_path_buf()))
}
