//! The Settings window (Univerter → Settings…, ⌘,): one small pane with the settings the app has, automatic update
//! checks and appearance (System / Light / Dark). It shows the app's own /settings/ page (the website build doesn't
//! include it) with the same response headers and navigation lock as the main window.
//!
//! Appearance is the website's own theme setting (localStorage `univerter:theme`, shared by both windows); the page
//! reports every change here so the whole app (title bars, alerts) follows it, and the other window re-reads it.
use tauri::{AppHandle, Manager, Theme, WebviewUrl, WebviewWindowBuilder};

use crate::{headers, is_app_page, open_in_browser, updates, HEADER_RULES};

pub const LABEL: &str = "settings";

/// Open the Settings window, or bring it to the front if it's already open.
pub fn open(app: &AppHandle) {
	if let Some(w) = app.get_webview_window(LABEL) {
		let _ = w.unminimize();
		let _ = w.show();
		let _ = w.set_focus();
		return;
	}
	let built = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("/settings/".into()))
		.title("Settings")
		.inner_size(440.0, 232.0)
		.resizable(false)
		.maximizable(false)
		.minimizable(false)
		.center()
		.on_web_resource_request(|request, response| headers::apply(&HEADER_RULES, request.uri().path(), response))
		.on_navigation(|url| {
			if is_app_page(url) {
				return true;
			}
			open_in_browser(url.as_str());
			false
		})
		.build();
	if let Ok(w) = built {
		let _ = w.set_focus();
	}
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Values {
	/// `None` until the first-launch question is answered (shown as off).
	auto_updates: Option<bool>,
}

#[tauri::command]
pub fn settings_get(app: AppHandle) -> Values {
	Values { auto_updates: app.try_state::<updates::Updates>().and_then(|u| u.auto()) }
}

#[tauri::command]
pub fn settings_set_auto_updates(app: AppHandle, on: bool) {
	if let Some(u) = app.try_state::<updates::Updates>() {
		u.set_auto(&app, on);
	}
}

/// Called by either window whenever the appearance changes (and once when the main window loads): the app follows it,
/// and every other window applies the stored value.
#[tauri::command]
pub fn set_app_theme(app: AppHandle, window: tauri::WebviewWindow, theme: String) {
	app.set_theme(match theme.as_str() {
		"light" => Some(Theme::Light),
		"dark" => Some(Theme::Dark),
		_ => None,
	});
	for (label, other) in app.webview_windows() {
		if label != window.label() {
			// No value is passed into the script: the page re-reads its own (shared) storage.
			let _ = other.eval("window.dispatchEvent(new Event('univerter:theme-sync'))");
		}
	}
}
