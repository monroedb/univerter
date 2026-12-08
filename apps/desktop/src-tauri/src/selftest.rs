//! In-app parity harness (docs/desktop-plan.md, section 9), compiled only with `--features selftest`.
//!
//!   UNIVERTER_SELFTEST=<manifest.json> UNIVERTER_SELFTEST_OUT=<empty dir> univerter-desktop
//!
//! The manifest lists scenarios: { "scenarios": [{ "name": "pdf-default", "files": ["fixtures/pdf/public/a.pdf"],
//! "ocr": "all" | ["a.pdf"] | [], "via": "input" | "open", "save": "folder" | "originals" }] } with paths relative to
//! the working directory. For each scenario the page (src/selftest.js) adds the files, clicks "Convert all", optionally
//! accepts OCR offers, then saves through the same native code users get:
//! - via "input" (default): through the page's file input, like a drop;
//! - via "open": the files are copied into <out>/<scenario>/ and handed to the running app with
//!   `open -a Univerter.app …`, the same Apple Event as a Dock drop or "Open With" (needs the bundled .app);
//! - via "drop": the files are copied into <out>/<scenario>/ and given to the window's native drag-and-drop handler
//!   (enter, then drop), the code a mouse drop onto the window runs;
//! - save "folder" (default): "Save to folder…" into <out>/<scenario>/;
//! - save "originals": "Save next to originals" (via "open" only), i.e. beside the copies in <out>/<scenario>/.
//! Run it with scripts/desktop-selftest.mjs, which also compares the results with the website's.
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{ipc::Response, State};

use crate::files::Files;

#[derive(Deserialize, Serialize, Clone)]
struct Scenario {
	name: String,
	files: Vec<String>,
	#[serde(default)]
	ocr: serde_json::Value,
	#[serde(default)]
	via: Option<String>,
	#[serde(default)]
	save: Option<String>,
}

#[derive(Deserialize)]
struct Manifest {
	scenarios: Vec<Scenario>,
}

pub struct Selftest {
	scenarios: Vec<Scenario>,
	out: PathBuf,
	next: Mutex<usize>,
	current: Mutex<Vec<PathBuf>>,
	dir: Mutex<PathBuf>,
	/// The scenario that started and hasn't reported done (a page reload mid-scenario would otherwise go unnoticed).
	running: Mutex<Option<String>>,
}

impl Selftest {
	/// Some(..) when the environment asks for a self-test run.
	pub fn from_env() -> Option<Selftest> {
		let manifest = std::env::var("UNIVERTER_SELFTEST").ok()?;
		let out = PathBuf::from(std::env::var("UNIVERTER_SELFTEST_OUT").expect("UNIVERTER_SELFTEST_OUT is required"));
		let text = std::fs::read_to_string(&manifest).expect("can't read the self-test manifest");
		let m: Manifest = serde_json::from_str(&text).expect("the self-test manifest isn't valid");
		println!("SELFTEST {} scenario(s) from {manifest}", m.scenarios.len());
		Some(Selftest { scenarios: m.scenarios, out, next: Mutex::new(0), current: Mutex::new(vec![]), dir: Mutex::new(PathBuf::new()), running: Mutex::new(None) })
	}
}

#[derive(Serialize)]
pub struct Step {
	name: String,
	files: Vec<StepFile>,
	ocr: serde_json::Value,
	via: String,
	save: String,
}

#[derive(Serialize)]
pub struct StepFile {
	index: usize,
	name: String,
}

/// The next scenario (and its output folder becomes "Save to folder…"'s answer), or null when all are done.
#[tauri::command]
pub fn selftest_next(test: State<'_, Selftest>, files: State<'_, Files>) -> Result<Option<Step>, String> {
	if let Some(name) = test.running.lock().unwrap().take() {
		selftest_finish(false, format!("scenario {name} was interrupted (the page reloaded before it finished)"));
	}
	let mut next = test.next.lock().unwrap();
	let Some(s) = test.scenarios.get(*next).cloned() else { return Ok(None) };
	*test.running.lock().unwrap() = Some(s.name.clone());
	*next += 1;
	let dir = test.out.join(&s.name);
	std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
	*files.preset_folder.lock().unwrap() = Some(dir);
	let paths: Vec<PathBuf> = s.files.iter().map(PathBuf::from).collect();
	let step = Step {
		name: s.name.clone(),
		files: paths
			.iter()
			.enumerate()
			.map(|(index, p)| StepFile { index, name: p.file_name().unwrap().to_string_lossy().into_owned() })
			.collect(),
		ocr: s.ocr,
		via: s.via.unwrap_or_else(|| "input".into()),
		save: s.save.unwrap_or_else(|| "folder".into()),
	};
	*test.dir.lock().unwrap() = test.out.join(&step.name);
	*test.current.lock().unwrap() = paths;
	println!("SELFTEST scenario {} ({} files)", step.name, step.files.len());
	Ok(Some(step))
}

/// One input file of the current scenario, as raw bytes (an ArrayBuffer in the page).
#[tauri::command]
pub fn selftest_file(test: State<'_, Selftest>, index: usize) -> Result<Response, String> {
	let path = test.current.lock().unwrap().get(index).cloned().ok_or("no such file")?;
	std::fs::read(&path).map(Response::new).map_err(|e| format!("{}: {e}", path.display()))
}

fn copy_inputs(test: &Selftest) -> Result<Vec<PathBuf>, String> {
	let dir = test.dir.lock().unwrap().clone();
	let mut copies = vec![];
	for path in test.current.lock().unwrap().iter() {
		let copy = dir.join(path.file_name().unwrap());
		std::fs::copy(path, &copy).map_err(|e| format!("{}: {e}", path.display()))?;
		copies.push(copy);
	}
	Ok(copies)
}

/// via "drop": copy the scenario's files into its folder and run the window's native drop handler with them.
#[tauri::command]
pub fn selftest_drop(app: tauri::AppHandle, test: State<'_, Selftest>) -> Result<(), String> {
	let paths = copy_inputs(&test)?;
	let position = tauri::PhysicalPosition::new(400.0, 300.0);
	crate::on_drag_drop(&app, &tauri::DragDropEvent::Enter { paths: paths.clone(), position });
	crate::on_drag_drop(&app, &tauri::DragDropEvent::Drop { paths, position });
	Ok(())
}

/// via "open": copy the scenario's files into its folder and hand them to this app through Launch Services.
#[tauri::command]
pub fn selftest_open(test: State<'_, Selftest>) -> Result<(), String> {
	let exe = std::env::current_exe().map_err(|e| e.to_string())?;
	let bundle = exe.ancestors().nth(3).filter(|p| p.extension().is_some_and(|e| e == "app"));
	let bundle = bundle.ok_or("via \"open\" needs the bundled app (cargo tauri build --debug --bundles app)")?;
	let copies = copy_inputs(&test)?;
	let status = std::process::Command::new("/usr/bin/open").arg("-a").arg(bundle).args(&copies).status().map_err(|e| e.to_string())?;
	if !status.success() {
		return Err(format!("open -a failed: {status}"));
	}
	Ok(())
}

/// The current scenario finished and saved its results.
#[tauri::command]
pub fn selftest_done(test: State<'_, Selftest>) {
	test.running.lock().unwrap().take();
}

#[tauri::command]
pub fn selftest_log(message: String) {
	println!("SELFTEST {message}");
}

#[tauri::command]
pub fn selftest_finish(ok: bool, message: String) {
	println!("SELFTEST {} {message}", if ok { "PASS" } else { "FAIL" });
	std::process::exit(if ok { 0 } else { 1 });
}
