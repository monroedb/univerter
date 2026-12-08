// Univerter for macOS (docs/desktop-plan.md). The window shows the same UI the website serves, built into the app
// (apps/web/build-desktop, `npm run build:desktop`) and served by Tauri's custom protocol with the website's own
// response headers (src/headers.rs). Native code only where the web version can't do the job: saving files, files
// handed over by macOS (Dock, Open With, ⌘O) and the app menu.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
mod headers;
mod opened;
#[cfg(feature = "selftest")]
mod selftest;

use std::sync::LazyLock;

use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder, Wry};

const WEBSITE: &str = "https://univerter.pages.dev";
const SOURCE: &str = "https://github.com/monroedb/univerter";

static HEADER_RULES: LazyLock<Vec<headers::Rule>> = LazyLock::new(headers::website_rules);

/// The app's own pages. Everything else opens in the default browser; the window never leaves the app.
fn is_app_page(url: &Url) -> bool {
	(url.scheme() == "tauri" && url.host_str() == Some("localhost")) || matches!(url.scheme(), "blob" | "about")
}

fn open_in_browser(url: &str) {
	if url.starts_with("https://") || url.starts_with("http://") || url.starts_with("mailto:") {
		let _ = std::process::Command::new("/usr/bin/open").arg(url).spawn();
	}
}

fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
	let sep = || PredefinedMenuItem::separator(app);
	let about = AboutMetadata {
		name: Some("Univerter".into()),
		version: Some(app.package_info().version.to_string()),
		copyright: Some("© 2026 monroedb. MIT licence.".into()),
		comments: Some("Free, private file conversion. Your files never leave your Mac.".into()),
		website: Some(WEBSITE.into()),
		..Default::default()
	};
	let app_menu = Submenu::with_items(
		app,
		"Univerter",
		true,
		&[
			&PredefinedMenuItem::about(app, Some("About Univerter"), Some(about))?,
			&sep()?,
			&PredefinedMenuItem::services(app, None)?,
			&sep()?,
			&PredefinedMenuItem::hide(app, None)?,
			&PredefinedMenuItem::hide_others(app, None)?,
			&PredefinedMenuItem::show_all(app, None)?,
			&sep()?,
			&PredefinedMenuItem::quit(app, None)?,
		],
	)?;
	let file = Submenu::with_items(
		app,
		"File",
		true,
		&[
			&MenuItem::with_id(app, "open", "Open…", true, Some("CmdOrCtrl+O"))?,
			&sep()?,
			&PredefinedMenuItem::close_window(app, None)?,
		],
	)?;
	let edit = Submenu::with_items(
		app,
		"Edit",
		true,
		&[
			&PredefinedMenuItem::undo(app, None)?,
			&PredefinedMenuItem::redo(app, None)?,
			&sep()?,
			&PredefinedMenuItem::cut(app, None)?,
			&PredefinedMenuItem::copy(app, None)?,
			&PredefinedMenuItem::paste(app, None)?,
			&PredefinedMenuItem::select_all(app, None)?,
		],
	)?;
	let view = Submenu::with_items(app, "View", true, &[&PredefinedMenuItem::fullscreen(app, None)?])?;
	let window = Submenu::with_items(
		app,
		"Window",
		true,
		&[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, Some("Zoom"))?],
	)?;
	let help = Submenu::with_items(
		app,
		"Help",
		true,
		&[
			&MenuItem::with_id(app, "website", "Univerter Website", true, None::<&str>)?,
			&MenuItem::with_id(app, "privacy", "Privacy", true, None::<&str>)?,
			&MenuItem::with_id(app, "source", "Source Code on GitHub", true, None::<&str>)?,
		],
	)?;
	window.set_as_windows_menu_for_nsapp()?;
	help.set_as_help_menu_for_nsapp()?;
	Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window, &help])
}

fn on_menu(app: &AppHandle, id: &str) {
	match id {
		"open" => opened::open_panel(app),
		"website" => open_in_browser(WEBSITE),
		"source" => open_in_browser(SOURCE),
		"privacy" => {
			if let Some(w) = app.get_webview_window("main") {
				let _ = w.eval("location.assign('/privacy/')");
			}
		}
		_ => {}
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
	let builder = tauri::Builder::default().manage(files::Files::default()).manage(opened::Opened::default());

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
		opened::take_opened_files,
		opened::read_opened_file,
		opened::source_folder,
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
			opened::take_opened_files,
			opened::read_opened_file,
			opened::source_folder,
			selftest::selftest_next,
			selftest::selftest_file,
			selftest::selftest_open,
			selftest::selftest_done,
			selftest::selftest_log,
			selftest::selftest_finish,
			spike_report,
		])
	};

	let app = builder
		.menu(menu)
		.on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
		.setup(|app| {
			#[allow(unused_mut)]
			let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("/".into()))
				.title("Univerter")
				.inner_size(1200.0, 860.0)
				.min_inner_size(420.0, 560.0)
				.initialization_script(include_str!("desktop.js"))
				// The website's _headers, path by path (worker scripts get their own strict CSP).
				.on_web_resource_request(|request, response| headers::apply(&HEADER_RULES, request.uri().path(), response))
				// Let the page's own drop zone receive dropped files (HTML5 drag and drop), as on the website.
				.disable_drag_drop_handler()
				// Keep converting at full speed while the window is hidden or in the background.
				.background_throttling(BackgroundThrottlingPolicy::Disabled)
				.on_navigation(|url| {
					if is_app_page(url) {
						return true;
					}
					open_in_browser(url.as_str());
					false
				})
				.on_new_window(|url, _| {
					open_in_browser(url.as_str());
					NewWindowResponse::Deny
				})
				// Single-file downloads of the page's own results (blob: URLs) go to ~/Downloads, as in a browser.
				// Anything else is refused.
				.on_download(|_, event| match event {
					DownloadEvent::Requested { url, .. } => matches!(url.scheme(), "blob" | "data"),
					_ => true,
				});

			#[cfg(feature = "selftest")]
			{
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
		.build(tauri::generate_context!())
		.expect("error while starting Univerter");

	app.run(|app, event| {
		// Files dropped on the Dock icon, "Open With → Univerter", or `open -a Univerter file…`.
		if let RunEvent::Opened { urls } = event {
			let paths = urls.iter().filter_map(|u| u.to_file_path().ok()).collect();
			app.state::<opened::Opened>().add(app, paths);
		}
	});
}
