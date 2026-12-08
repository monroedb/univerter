// Univerter for macOS (docs/desktop-plan.md). The window shows the same UI the website serves, built into the app
// (apps/web/build-desktop, `npm run build:desktop`) and answered by Tauri's custom protocol with the website's
// isolation headers (tauri.conf.json). Native code only where the web version can't do the job: saving files.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
#[cfg(feature = "selftest")]
mod selftest;

use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{Url, WebviewUrl, WebviewWindowBuilder};

/// The app's own pages. Everything else opens in the default browser; the window never leaves the app.
fn is_app_page(url: &Url) -> bool {
	(url.scheme() == "tauri" && url.host_str() == Some("localhost")) || matches!(url.scheme(), "blob" | "about")
}

fn open_in_browser(url: &Url) {
	if matches!(url.scheme(), "http" | "https" | "mailto") {
		let _ = std::process::Command::new("/usr/bin/open").arg(url.as_str()).spawn();
	}
}

/// Phase 0 spike (src/spike.js): the page reports what WKWebView offers; printed, optionally saved, then the app exits.
#[cfg(feature = "selftest")]
#[tauri::command]
fn spike_report(report: serde_json::Value) {
	let text = serde_json::to_string_pretty(&report).unwrap_or_default();
	println!("SPIKE_REPORT {text}");
	if let Ok(path) = std::env::var("UNIVERTER_SPIKE_OUT") {
		let _ = std::fs::write(path, &text);
	}
	std::process::exit(0);
}

fn main() {
	let builder = tauri::Builder::default().manage(files::Files::default());

	#[cfg(not(feature = "selftest"))]
	let builder = builder.invoke_handler(tauri::generate_handler![
		files::pick_folder,
		files::pick_save_file,
		files::fs_kind,
		files::fs_mkdir,
		files::file_create,
		files::file_create_target,
		files::file_write,
		files::file_close,
		files::file_abort,
	]);

	#[cfg(feature = "selftest")]
	let builder = {
		let builder = match selftest::Selftest::from_env() {
			Some(test) => builder.manage(test),
			None => builder,
		};
		builder.invoke_handler(tauri::generate_handler![
			files::pick_folder,
			files::pick_save_file,
			files::fs_kind,
			files::fs_mkdir,
			files::file_create,
			files::file_create_target,
			files::file_write,
			files::file_close,
			files::file_abort,
			selftest::selftest_next,
			selftest::selftest_file,
			selftest::selftest_log,
			selftest::selftest_finish,
			spike_report,
		])
	};

	builder
		.setup(|app| {
			#[allow(unused_mut)]
			let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("/".into()))
				.title("Univerter")
				.inner_size(1200.0, 860.0)
				.min_inner_size(420.0, 560.0)
				.initialization_script(include_str!("desktop.js"))
				// Let the page's own drop zone receive dropped files (HTML5 drag and drop), as on the website.
				.disable_drag_drop_handler()
				// Keep converting at full speed while the window is hidden or in the background.
				.background_throttling(BackgroundThrottlingPolicy::Disabled)
				.on_navigation(|url| {
					if is_app_page(url) {
						return true;
					}
					open_in_browser(url);
					false
				})
				.on_new_window(|url, _| {
					open_in_browser(&url);
					NewWindowResponse::Deny
				})
				// Single-file downloads (<a download>) go to ~/Downloads, as in a browser; "name (1).ext" if taken.
				.on_download(|_, event| !matches!(event, DownloadEvent::Requested { ref url, .. } if !matches!(url.scheme(), "blob" | "data")));

			#[cfg(feature = "selftest")]
			{
				use tauri::Manager;
				if app.try_state::<selftest::Selftest>().is_some() {
					window = window.initialization_script(include_str!("selftest.js"));
				}
				if std::env::var("UNIVERTER_SPIKE").is_ok() {
					window = window.initialization_script(include_str!("spike.js"));
				}
			}

			window.build()?;
			Ok(())
		})
		.run(tauri::generate_context!())
		.expect("error while running Univerter");
}
