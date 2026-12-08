//! Native saving (docs/desktop-plan.md, section 5.3). WKWebView has no File System Access API, so the page gets small
//! stand-ins for `showDirectoryPicker` / `showSaveFilePicker` (src/desktop.js) backed by these commands. The website's
//! own saving code (apps/web/src/lib/download/save.ts) then runs unchanged.
//!
//! Safety: the page can only write inside a folder the user picked in the folder panel, or to the one file chosen in
//! the save panel. Relative paths are checked component by component, and files in a picked folder are always created
//! new (never overwritten): the page already names collisions "name (1).ext".
use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

use objc2::MainThreadMarker;
use objc2_app_kit::{NSModalResponseOK, NSOpenPanel, NSSavePanel};
use objc2_foundation::NSString;
use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::State;

#[derive(Default)]
pub struct Files {
	next: AtomicU32,
	/// Folders picked by the user (id → path).
	roots: Mutex<HashMap<u32, PathBuf>>,
	/// Files chosen in the save panel (id → path).
	targets: Mutex<HashMap<u32, PathBuf>>,
	/// Files being written (id → open file and its path, for removal on abort).
	open: Mutex<HashMap<u32, (File, PathBuf)>>,
	/// Self-test only: "Save to folder…" picks this folder without showing the panel.
	pub preset_folder: Mutex<Option<PathBuf>>,
}

impl Files {
	fn id(&self) -> u32 {
		self.next.fetch_add(1, Ordering::Relaxed) + 1
	}

	/// Allow writing inside `path` (a folder the user picked, or the folder of a file they opened). One id per folder.
	pub fn add_root(&self, path: PathBuf) -> Picked {
		let mut roots = self.roots.lock().unwrap();
		let name = name_of(&path);
		if let Some((&id, _)) = roots.iter().find(|(_, p)| **p == path) {
			return Picked { id, name };
		}
		let id = self.id();
		roots.insert(id, path);
		Picked { id, name }
	}
}

#[derive(Serialize)]
pub struct Picked {
	id: u32,
	name: String,
}

fn name_of(path: &Path) -> String {
	path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.display().to_string())
}

/// `relative` inside `root`, refusing anything that could leave it.
fn inside(root: &Path, relative: &str) -> Result<PathBuf, String> {
	let mut out = root.to_path_buf();
	for part in relative.split('/').filter(|p| !p.is_empty()) {
		let mut parts = Path::new(part).components();
		match (parts.next(), parts.next()) {
			(Some(Component::Normal(name)), None) if !part.contains('\0') => out.push(name),
			_ => return Err(format!("Not a valid name: {part}")),
		}
	}
	Ok(out)
}

fn root(files: &Files, id: u32) -> Result<PathBuf, String> {
	files.roots.lock().unwrap().get(&id).cloned().ok_or_else(|| "That folder is no longer available.".into())
}

/// Folder panel. Synchronous commands run on the main thread, which AppKit panels need.
#[tauri::command]
pub fn pick_folder(files: State<'_, Files>) -> Option<Picked> {
	let path = match files.preset_folder.lock().unwrap().clone() {
		Some(preset) => preset,
		None => {
			let mtm = MainThreadMarker::new()?;
			let panel = NSOpenPanel::openPanel(mtm);
			panel.setCanChooseDirectories(true);
			panel.setCanChooseFiles(false);
			panel.setAllowsMultipleSelection(false);
			panel.setCanCreateDirectories(true);
			panel.setPrompt(Some(&NSString::from_str("Save Here")));
			panel.setMessage(Some(&NSString::from_str("Choose where Univerter saves converted files.")));
			if panel.runModal() != NSModalResponseOK {
				return None;
			}
			PathBuf::from(panel.URL()?.path()?.to_string())
		}
	};
	Some(files.add_root(path))
}

/// Save panel for one file (e.g. "Download all (.zip)"). The panel itself asks before replacing an existing file.
#[tauri::command]
pub fn pick_save_file(files: State<'_, Files>, suggested_name: String) -> Option<Picked> {
	let mtm = MainThreadMarker::new()?;
	let panel = NSSavePanel::savePanel(mtm);
	panel.setCanCreateDirectories(true);
	panel.setNameFieldStringValue(&NSString::from_str(&suggested_name));
	if panel.runModal() != NSModalResponseOK {
		return None;
	}
	let path = PathBuf::from(panel.URL()?.path()?.to_string());
	let id = files.id();
	let name = name_of(&path);
	files.targets.lock().unwrap().insert(id, path);
	Some(Picked { id, name })
}

/// "file", "dir" or null for a path inside a picked folder.
#[tauri::command]
pub async fn fs_kind(files: State<'_, Files>, root_id: u32, path: String) -> Result<Option<&'static str>, String> {
	let p = inside(&root(&files, root_id)?, &path)?;
	Ok(match std::fs::symlink_metadata(&p) {
		Ok(m) if m.is_dir() => Some("dir"),
		Ok(_) => Some("file"),
		Err(_) => None,
	})
}

#[tauri::command]
pub async fn fs_mkdir(files: State<'_, Files>, root_id: u32, path: String) -> Result<(), String> {
	let p = inside(&root(&files, root_id)?, &path)?;
	std::fs::create_dir_all(p).map_err(|e| e.to_string())
}

/// Create a new file inside a picked folder (fails if it exists). Returns a handle for file_write/file_close.
#[tauri::command]
pub async fn file_create(files: State<'_, Files>, root_id: u32, path: String) -> Result<u32, String> {
	let p = inside(&root(&files, root_id)?, &path)?;
	let file = OpenOptions::new().write(true).create_new(true).open(&p).map_err(|e| e.to_string())?;
	let id = files.id();
	files.open.lock().unwrap().insert(id, (file, p));
	Ok(id)
}

/// Create (or replace, as confirmed in the save panel) the file chosen in the save panel.
#[tauri::command]
pub async fn file_create_target(files: State<'_, Files>, target_id: u32) -> Result<u32, String> {
	let p = files.targets.lock().unwrap().get(&target_id).cloned().ok_or("That file is no longer available.")?;
	let file = File::create(&p).map_err(|e| e.to_string())?;
	let id = files.id();
	files.open.lock().unwrap().insert(id, (file, p));
	Ok(id)
}

/// Append the raw request body (sent as bytes, not JSON) to an open file named by the `x-univerter-file` header.
#[tauri::command]
pub async fn file_write(files: State<'_, Files>, request: Request<'_>) -> Result<(), String> {
	let id: u32 = request
		.headers()
		.get("x-univerter-file")
		.and_then(|v| v.to_str().ok())
		.and_then(|v| v.parse().ok())
		.ok_or("missing file handle")?;
	let InvokeBody::Raw(bytes) = request.body() else { return Err("expected raw bytes".into()) };
	let mut open = files.open.lock().unwrap();
	let (file, _) = open.get_mut(&id).ok_or("file is not open")?;
	file.write_all(bytes).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn file_close(files: State<'_, Files>, id: u32) -> Result<(), String> {
	let (mut file, _) = files.open.lock().unwrap().remove(&id).ok_or("file is not open")?;
	file.flush().map_err(|e| e.to_string())
}

/// Close and remove a partly written file.
#[tauri::command]
pub async fn file_abort(files: State<'_, Files>, id: u32) -> Result<(), String> {
	if let Some((file, path)) = files.open.lock().unwrap().remove(&id) {
		drop(file);
		let _ = std::fs::remove_file(path);
	}
	Ok(())
}

#[cfg(test)]
mod tests {
	use super::inside;
	use std::path::Path;

	#[test]
	fn stays_inside_the_folder() {
		let root = Path::new("/tmp/out");
		assert_eq!(inside(root, "a/b.md").unwrap(), Path::new("/tmp/out/a/b.md"));
		assert_eq!(inside(root, "report (1).md").unwrap(), Path::new("/tmp/out/report (1).md"));
		for bad in ["../x", "a/../../x", "a/./b", ".", "..", "a\0b"] {
			assert!(inside(root, bad).is_err(), "{bad:?} must be refused");
		}
		// Leading or doubled slashes are just empty components, never an absolute path.
		assert_eq!(inside(root, "/etc/passwd").unwrap(), Path::new("/tmp/out/etc/passwd"));
	}

	/// RUSTSEC-2026-0649 / -0650 (serde_json < 1.0.157) need the key "$serde_json::private::RawValue" as an object key.
	/// Data from the user's files (names, folder paths) only reaches Rust as JSON *string values* under keys our own
	/// scripts write (src/desktop.js), escaped like JSON.stringify does. Even the advisory's attack used as a file name
	/// stays one string: no extra key, no deep nesting, no stack overflow, and the name comes back unchanged.
	#[test]
	fn hostile_file_names_stay_string_values() {
		let mut attack = "1".to_string();
		for _ in 0..400 {
			let text = format!("{}{attack}{}", "[".repeat(120), "]".repeat(120)).replace('\\', "\\u005c").replace('"', "\\u0022");
			attack = format!(r#"{{"$serde_json::private::RawValue":"{text}"}}"#);
		}
		for name in [attack.as_str(), r#"x"},"$serde_json::private::RawValue":"[[[1]]]"#, "a\"b\\c\n.md"] {
			let path = format!("lectures/{name}.md");
			// What the page sends for fs_kind / file_create: { rootId, path }, serialized as a JSON text.
			let body = serde_json::to_vec(&serde_json::json!({ "rootId": 1, "path": path })).unwrap();
			let parsed: serde_json::Value = serde_json::from_slice(&body).unwrap(); // what Tauri does (ipc/protocol.rs)
			let obj = parsed.as_object().unwrap();
			assert_eq!(obj.keys().collect::<Vec<_>>(), ["path", "rootId"]);
			assert_eq!(obj["path"], path.as_str());
		}
	}
}
