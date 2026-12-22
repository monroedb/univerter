//! Settings: the panel the website and the app share (apps/web/src/lib/settings-panel/), opened in the main window by
//! its gear button or by Univerter → Settings… (⌘,). The app's part is the Updates section (the same setting as the
//! menu's checkbox and the first-launch question, and "Check now"), the version for About, and following the page's
//! appearance (title bars, alerts).
use tauri::{AppHandle, Manager, Theme};

use crate::updates;

/// Univerter → Settings… (⌘,): bring the main window back (it may be minimized or hidden) and open Settings in it.
pub fn open(app: &AppHandle) {
	let Some(w) = app.get_webview_window("main") else { return };
	let _ = w.unminimize();
	let _ = w.show();
	let _ = w.set_focus();
	let _ = w.eval("window.dispatchEvent(new Event('univerter:open-settings'))");
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Values {
	/// `None` until the first-launch question is answered (shown as off).
	auto_updates: Option<bool>,
	version: String,
}

#[tauri::command]
pub fn settings_get(app: AppHandle) -> Values {
	Values {
		auto_updates: app.try_state::<updates::Updates>().and_then(|u| u.auto()),
		version: app.package_info().version.to_string(),
	}
}

#[tauri::command]
pub fn settings_set_auto_updates(app: AppHandle, on: bool) {
	if let Some(u) = app.try_state::<updates::Updates>() {
		u.set_auto(&app, on);
	}
}

/// Settings → Updates → Check now: the same check as Univerter → Check for Updates… (it says what it found).
#[tauri::command]
pub fn settings_check_updates(app: AppHandle) {
	tauri::async_runtime::spawn(updates::check(app, true));
}

/// Called whenever the page's appearance changes (and once when it loads): the app (title bars, alerts) follows it.
#[tauri::command]
pub fn set_app_theme(app: AppHandle, theme: String) {
	app.set_theme(match theme.as_str() {
		"light" => Some(Theme::Light),
		"dark" => Some(Theme::Dark),
		_ => None,
	});
}
