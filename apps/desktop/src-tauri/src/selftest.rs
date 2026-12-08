//! In-app parity harness (docs/desktop-plan.md, section 9), compiled only with `--features selftest`.
//!
//!   UNIVERTER_SELFTEST=<manifest.json> UNIVERTER_SELFTEST_OUT=<empty dir> univerter-desktop
//!
//! The manifest lists scenarios: { "scenarios": [{ "name": "pdf-default", "files": ["fixtures/pdf/public/a.pdf"],
//! "ocr": "all" | ["a.pdf"] | [] }] } with paths relative to the working directory. For each scenario the page
//! (src/selftest.js) adds the files through the real file input, clicks "Convert all", optionally accepts OCR offers,
//! then clicks "Save to folder…", which saves into <out>/<scenario name>/ through the same native code users get.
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
}

impl Selftest {
	/// Some(..) when the environment asks for a self-test run.
	pub fn from_env() -> Option<Selftest> {
		let manifest = std::env::var("UNIVERTER_SELFTEST").ok()?;
		let out = PathBuf::from(std::env::var("UNIVERTER_SELFTEST_OUT").expect("UNIVERTER_SELFTEST_OUT is required"));
		let text = std::fs::read_to_string(&manifest).expect("can't read the self-test manifest");
		let m: Manifest = serde_json::from_str(&text).expect("the self-test manifest isn't valid");
		println!("SELFTEST {} scenario(s) from {manifest}", m.scenarios.len());
		Some(Selftest { scenarios: m.scenarios, out, next: Mutex::new(0), current: Mutex::new(vec![]) })
	}
}

#[derive(Serialize)]
pub struct Step {
	name: String,
	files: Vec<StepFile>,
	ocr: serde_json::Value,
}

#[derive(Serialize)]
pub struct StepFile {
	index: usize,
	name: String,
}

/// The next scenario (and its output folder becomes "Save to folder…"'s answer), or null when all are done.
#[tauri::command]
pub fn selftest_next(test: State<'_, Selftest>, files: State<'_, Files>) -> Result<Option<Step>, String> {
	let mut next = test.next.lock().unwrap();
	let Some(s) = test.scenarios.get(*next).cloned() else { return Ok(None) };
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
	};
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

#[tauri::command]
pub fn selftest_log(message: String) {
	println!("SELFTEST {message}");
}

#[tauri::command]
pub fn selftest_finish(ok: bool, message: String) {
	println!("SELFTEST {} {message}", if ok { "PASS" } else { "FAIL" });
	std::process::exit(if ok { 0 } else { 1 });
}
