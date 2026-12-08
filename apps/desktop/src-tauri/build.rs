// DONATE_URL is written once, in the website's site.ts; the app takes it from there at build time, so the menu, the
// About panel and the website can never disagree.
fn main() {
	let site = "../../web/src/lib/site.ts";
	println!("cargo:rerun-if-changed={site}");
	let text = std::fs::read_to_string(site).expect("read apps/web/src/lib/site.ts");
	let url = text
		.lines()
		.find_map(|l| l.trim().strip_prefix("export const DONATE_URL = '")?.strip_suffix("';"))
		.expect("site.ts: export const DONATE_URL = '…';");
	assert!(url.starts_with("https://") && !url.contains(['"', '\'', ' ']), "DONATE_URL must be a plain https URL");
	println!("cargo:rustc-env=UNIVERTER_DONATE_URL={url}");
	tauri_build::build()
}
