//! Updates (docs/desktop.md, "Updates"): on first launch the app asks whether it may
//! check for updates. If the answer is yes, it checks at most once a day. "Check for Updates…" in the app menu always
//! checks when clicked; "Check for Updates Automatically" changes the first answer.
//!
//! A check is the app's only network request: it downloads `latest.json` from the project's GitHub Releases
//! (tauri.conf.json, plugins.updater.endpoints). No files, file names or settings are sent. An update is installed
//! only after the user agrees, and only if its signature matches the public key built into the app (the private key
//! is kept by the maintainers and the release workflow's secrets; it is never in the repository).
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use objc2::MainThreadMarker;
use objc2_app_kit::{NSAlert, NSAlertFirstButtonReturn, NSApplication};
use objc2_foundation::NSString;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::UpdaterExt;

const DAY: u64 = 24 * 60 * 60;

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
	/// None until the first-launch question is answered.
	pub auto_updates: Option<bool>,
	/// Unix seconds of the last automatic check.
	pub last_check: u64,
}

#[derive(Default)]
pub struct Updates {
	settings: Mutex<Settings>,
	/// The menu's checkbox, kept in step with the setting.
	pub auto_item: Mutex<Option<tauri::menu::CheckMenuItem<tauri::Wry>>>,
	busy: Mutex<bool>,
}

fn now() -> u64 {
	SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn settings_path(app: &AppHandle) -> Option<PathBuf> {
	app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

impl Updates {
	pub fn load(app: &AppHandle) -> Updates {
		let settings = settings_path(app)
			.and_then(|p| std::fs::read(p).ok())
			.and_then(|b| serde_json::from_slice(&b).ok())
			.unwrap_or_default();
		Updates { settings: Mutex::new(settings), ..Default::default() }
	}

	pub fn auto(&self) -> Option<bool> {
		self.settings.lock().unwrap().auto_updates
	}

	fn save(&self, app: &AppHandle) {
		let settings = self.settings.lock().unwrap().clone();
		if let Some(path) = settings_path(app) {
			let _ = std::fs::create_dir_all(path.parent().unwrap());
			let _ = std::fs::write(path, serde_json::to_vec_pretty(&settings).unwrap_or_default());
		}
	}

	pub fn set_auto(&self, app: &AppHandle, on: bool) {
		self.settings.lock().unwrap().auto_updates = Some(on);
		self.save(app);
		if let Some(item) = &*self.auto_item.lock().unwrap() {
			let _ = item.set_checked(on);
		}
		// An open Settings window shows the new value (the menu's checkbox can change it behind the window's back).
		if let Some(w) = app.get_webview_window(crate::settings::LABEL) {
			let _ = w.eval("window.dispatchEvent(new Event('univerter:settings-sync'))");
		}
	}
}

/// A modal alert on the main thread; returns the index of the button pressed (0 = first).
async fn alert(app: &AppHandle, title: String, text: String, buttons: Vec<&'static str>) -> usize {
	let (tx, rx) = std::sync::mpsc::channel();
	let shown = app.run_on_main_thread(move || {
		let Some(mtm) = MainThreadMarker::new() else { return };
		let alert = NSAlert::new(mtm);
		alert.setMessageText(&NSString::from_str(&title));
		alert.setInformativeText(&NSString::from_str(&text));
		for b in &buttons {
			alert.addButtonWithTitle(&NSString::from_str(b));
		}
		NSApplication::sharedApplication(mtm).activate();
		let response = alert.runModal();
		let _ = tx.send((response - NSAlertFirstButtonReturn).max(0) as usize);
	});
	if shown.is_err() {
		return usize::MAX;
	}
	tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or(usize::MAX)).await.unwrap_or(usize::MAX)
}

/// Test builds only (`--features selftest`): an end-to-end update test against a local server
/// (scripts/desktop-update-test.mjs). Release builds have no way to change where updates come from.
#[cfg(feature = "selftest")]
mod test_hooks {
	pub fn endpoint() -> Option<tauri::Url> {
		std::env::var("UNIVERTER_UPDATE_ENDPOINT").ok().and_then(|u| u.parse().ok())
	}
	pub fn active() -> bool {
		std::env::var("UNIVERTER_UPDATE_TEST").is_ok()
	}
	pub fn report(line: &str) {
		if let Ok(path) = std::env::var("UNIVERTER_UPDATE_TEST_REPORT") {
			use std::io::Write;
			if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
				let _ = writeln!(f, "{line}");
			}
		}
		println!("UPDATE_TEST {line}");
	}
}
#[cfg(not(feature = "selftest"))]
mod test_hooks {
	pub fn endpoint() -> Option<tauri::Url> {
		None
	}
	pub fn active() -> bool {
		false
	}
	pub fn report(_: &str) {}
}

/// Check now. `interactive` (menu): always say what happened. Automatic: stay quiet unless there is an update.
pub async fn check(app: AppHandle, interactive: bool) {
	let state = app.state::<Updates>();
	{
		let mut busy = state.busy.lock().unwrap();
		if *busy {
			return;
		}
		*busy = true;
	}
	if !interactive && !test_hooks::active() {
		state.settings.lock().unwrap().last_check = now();
		state.save(&app);
	}
	let result = async {
		let mut builder = app.updater_builder();
		if let Some(url) = test_hooks::endpoint() {
			builder = builder.endpoints(vec![url])?;
		}
		builder.build()?.check().await
	}
	.await;
	let current = app.package_info().version.to_string();
	match result {
		Ok(Some(update)) => {
			test_hooks::report(&format!("found {}", update.version));
			let notes = update.body.clone().filter(|b| !b.trim().is_empty()).map(|b| format!("\n\n{b}")).unwrap_or_default();
			let install = test_hooks::active()
				|| alert(
					&app,
					format!("Univerter {} is available", update.version),
					format!("You have version {current}. The update is checked against Univerter's signing key before it's installed.{notes}"),
					vec!["Install and Restart", "Later"],
				)
				.await == 0;
			if install {
				match update.download_and_install(|_, _| {}, || {}).await {
					Ok(()) => {
						test_hooks::report(&format!("installed {}", update.version));
						app.restart();
					}
					Err(e) => {
						test_hooks::report(&format!("error {e}"));
						if !test_hooks::active() {
							alert(&app, "The update couldn't be installed".into(), e.to_string(), vec!["OK"]).await;
						}
					}
				}
			}
		}
		Ok(None) => {
			test_hooks::report(&format!("up-to-date {current}"));
			if interactive && !test_hooks::active() {
				alert(&app, "Univerter is up to date".into(), format!("You have the newest version, {current}."), vec!["OK"]).await;
			}
		}
		Err(e) => {
			test_hooks::report(&format!("error {e}"));
			if interactive && !test_hooks::active() {
				alert(&app, "Couldn't check for updates".into(), format!("{e}\n\nCheck your internet connection and try again."), vec!["OK"]).await;
			}
		}
	}
	*state.busy.lock().unwrap() = false;
}

/// After start-up: ask the first-launch question if it hasn't been answered, then check at most once a day while
/// automatic checks are on (looked at hourly, so a Mac that stays awake for days still checks daily).
pub fn start(app: &AppHandle) {
	let app = app.clone();
	tauri::async_runtime::spawn(async move {
		if test_hooks::active() {
			test_hooks::report(&format!("start {}", app.package_info().version));
			check(app.clone(), false).await;
			std::process::exit(0);
		}
		tokio_sleep(Duration::from_secs(2)).await;
		let state = app.state::<Updates>();
		if state.auto().is_none() {
			let answer = alert(
				&app,
				"Check for updates automatically?".into(),
				"Univerter can check GitHub for a new version once a day. The check only asks whether a newer version \
				 exists: no files, file names or settings are sent, and nothing is installed without asking you.\n\n\
				 You can change this later in the Univerter menu."
					.into(),
				vec!["Check Automatically", "Don't Check"],
			)
			.await;
			if answer == usize::MAX {
				return; // the question couldn't be shown; ask again next launch
			}
			state.set_auto(&app, answer == 0);
		}
		loop {
			let due = { now().saturating_sub(app.state::<Updates>().settings.lock().unwrap().last_check) >= DAY };
			if app.state::<Updates>().auto() == Some(true) && due {
				check(app.clone(), false).await;
			}
			tokio_sleep(Duration::from_secs(60 * 60)).await;
		}
	});
}

async fn tokio_sleep(d: Duration) {
	let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(d)).await;
}
