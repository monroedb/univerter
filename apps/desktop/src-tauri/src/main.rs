// Univerter for macOS (docs/desktop.md). The window shows the same UI the website serves, built into the app
// (apps/web/build-desktop, `npm run build:desktop`) and served by Tauri's custom protocol with the website's own
// response headers (src/headers.rs). Native code only where the web version can't do the job: saving files, files
// handed over by macOS (Dock, Open With, ⌘O, drops on the window), updates and the app menu.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod about;
mod files;
mod headers;
mod opened;
#[cfg(feature = "selftest")]
mod selftest;
mod settings;
mod updates;

use std::sync::LazyLock;

use tauri::menu::{CheckMenuItem, Menu, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu};
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, DragDropEvent, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent, Wry};

const WEBSITE: &str = "https://univerter.app";
const SOURCE: &str = "https://github.com/monroedb/univerter";
/// Buy Me a Coffee: DONATE_URL from the website's site.ts, read by build.rs.
const DONATE: &str = env!("UNIVERTER_DONATE_URL");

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
	let app_menu = Submenu::with_items(
		app,
		"Univerter",
		true,
		&[
			&MenuItem::with_id(app, "about", "About Univerter", true, None::<&str>)?,
			&MenuItem::with_id(app, "check_updates", "Check for Updates…", true, None::<&str>)?,
			&CheckMenuItem::with_id(app, "auto_updates", "Check for Updates Automatically", true, false, None::<&str>)?,
			&sep()?,
			&MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?,
			&sep()?,
			&MenuItem::with_id(app, "donate", "Buy Me a Coffee…", true, None::<&str>)?,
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
			&MenuItem::with_id(app, "licences", "Open-Source Licences", true, None::<&str>)?,
		],
	)?;
	window.set_as_windows_menu_for_nsapp()?;
	help.set_as_help_menu_for_nsapp()?;
	Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window, &help])
}

fn on_menu(app: &AppHandle, id: &str) {
	match id {
		"open" => opened::open_panel(app),
		"check_updates" => {
			tauri::async_runtime::spawn(updates::check(app.clone(), true));
		}
		"auto_updates" => {
			// The checkbox has already toggled itself; store what it shows now.
			if let Some(item) = auto_updates_item(app) {
				let on = item.is_checked().unwrap_or(false);
				app.state::<updates::Updates>().set_auto(app, on);
			}
		}
		"about" => about::show(
			"Free, private file conversion.\nYour files never leave your Mac.",
			&[("univerter.app", WEBSITE), ("Source code", SOURCE), ("Buy Me a Coffee", DONATE)],
		),
		"settings" => settings::open(app),
		"donate" => open_in_browser(DONATE),
		"website" => open_in_browser(WEBSITE),
		"source" => open_in_browser(SOURCE),
		"licences" => {
			// The notices built into the app (Contents/Resources/licenses), shown by the default browser, offline.
			if let Ok(file) = app.path().resource_dir().map(|d| d.join("licenses/rust-crates.html")) {
				let _ = std::process::Command::new("/usr/bin/open").arg(file).spawn();
			}
		}
		"privacy" => {
			if let Some(w) = app.get_webview_window("main") {
				let _ = w.eval("location.assign('/privacy/')");
			}
		}
		_ => {}
	}
}

fn auto_updates_item(app: &AppHandle) -> Option<CheckMenuItem<Wry>> {
	let menu = app.menu()?;
	menu.items().ok()?.into_iter().find_map(|item| match item {
		MenuItemKind::Submenu(sub) => sub.get("auto_updates").and_then(|i| i.as_check_menuitem().cloned()),
		_ => None,
	})
}

/// Files dragged onto the window (native drag and drop, so their paths are known and "Save next to originals" works).
/// The page's own drop overlay is driven by the events src/desktop.js replays; the files take the Dock-drop route.
pub fn on_drag_drop(app: &AppHandle, event: &DragDropEvent) {
	let Some(window) = app.get_webview_window("main") else { return };
	match event {
		DragDropEvent::Enter { paths, .. } if !paths.is_empty() => {
			let _ = window.eval(format!("window.__univerterDesktop && window.__univerterDesktop.dragEnter({})", paths.len()));
		}
		DragDropEvent::Leave => {
			let _ = window.eval("window.__univerterDesktop && window.__univerterDesktop.dragLeave()");
		}
		DragDropEvent::Drop { paths, .. } => {
			let _ = window.eval("window.__univerterDesktop && window.__univerterDesktop.dragLeave()");
			app.state::<opened::Opened>().add(app, paths.clone());
		}
		_ => {}
	}
}

/// Capability report (src/spike.js, test builds only): the page reports what WKWebView offers; printed, optionally saved, then the app exits.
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
		settings::settings_get,
		settings::settings_set_auto_updates,
		settings::settings_check_updates,
		settings::set_app_theme,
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
			settings::settings_get,
			settings::settings_set_auto_updates,
			settings::settings_check_updates,
			settings::set_app_theme,
			selftest::selftest_next,
			selftest::selftest_file,
			selftest::selftest_open,
			selftest::selftest_drop,
			selftest::selftest_done,
			selftest::selftest_log,
			selftest::selftest_finish,
			spike_report,
		])
	};

	let app = builder
		.plugin(tauri_plugin_updater::Builder::new().build())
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

			// Self-test and spike runs never ask about updates or check for them.
			#[allow(unused_mut)]
			let mut updates = true;
			#[cfg(feature = "selftest")]
			{
				if app.try_state::<selftest::Selftest>().is_some() {
					window = window.initialization_script(include_str!("selftest.js"));
					updates = false;
				}
				if std::env::var("UNIVERTER_SPIKE").is_ok() {
					window = window.initialization_script(include_str!("spike.js"));
					updates = false;
				}
			}

			let window = window.build()?;
			let handle = app.handle().clone();
			window.on_window_event(move |event| {
				if let WindowEvent::DragDrop(drop) = event {
					on_drag_drop(&handle, drop);
				}
			});

			let state = updates::Updates::load(app.handle());
			let auto = state.auto();
			app.manage(state);
			if let Some(item) = auto_updates_item(app.handle()) {
				*app.state::<updates::Updates>().auto_item.lock().unwrap() = Some(item.clone());
				let _ = item.set_checked(auto == Some(true));
			}
			if updates {
				updates::start(app.handle());
			}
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
