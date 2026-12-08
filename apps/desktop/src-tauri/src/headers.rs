//! Response headers from the website's own `apps/web/static/_headers` (docs/DECISIONS.md D5), applied to every file
//! the app serves, so the app and the website keep one source of truth. This is what gives worker scripts their
//! strict CSP (`/_app/*`, `/engines/*`), which Tauri's protocol alone doesn't send (docs/desktop-plan.md, section 13).
//!
//! Semantics follow the static host's: every rule whose path matches applies (`/*` matches everything, a trailing
//! `*` is a prefix match). A header set by several matching rules keeps the last value, except Content-Security-Policy,
//! where each matching rule adds its own policy and all of them are enforced, as on the website.
//!
//! Cache-Control is left out: it tells browsers when to revalidate files after a website deploy, but the app's files
//! can't change until the app itself is updated, so revalidating them (`/engines/*`) would only be wasted work. (No
//! speed difference was measurable either way in the lecture self-test.)
use tauri::http::{HeaderName, HeaderValue, Response};

const HEADERS_FILE: &str = include_str!("../../../web/static/_headers");

pub struct Rule {
	pattern: String,
	headers: Vec<(HeaderName, HeaderValue)>,
}

pub fn parse(text: &str) -> Vec<Rule> {
	let mut rules: Vec<Rule> = vec![];
	for line in text.lines() {
		let trimmed = line.trim();
		if trimmed.is_empty() || trimmed.starts_with('#') {
			continue;
		}
		if !line.starts_with(char::is_whitespace) {
			rules.push(Rule { pattern: trimmed.to_string(), headers: vec![] });
		} else if let (Some(rule), Some((name, value))) = (rules.last_mut(), trimmed.split_once(':')) {
			let name = HeaderName::from_bytes(name.trim().as_bytes()).expect("bad header name in _headers");
			let value = HeaderValue::from_str(value.trim()).expect("bad header value in _headers");
			rule.headers.push((name, value));
		}
	}
	rules
}

fn matches(pattern: &str, path: &str) -> bool {
	match pattern.strip_suffix('*') {
		Some(prefix) => path.starts_with(prefix),
		None => path == pattern,
	}
}

pub fn apply<T>(rules: &[Rule], path: &str, response: &mut Response<T>) {
	let headers = response.headers_mut();
	let csp = tauri::http::header::CONTENT_SECURITY_POLICY;
	let mut replaced_csp = false;
	for rule in rules.iter().filter(|r| matches(&r.pattern, path)) {
		for (name, value) in &rule.headers {
			if *name == tauri::http::header::CACHE_CONTROL {
				continue;
			}
			if *name == csp {
				// Tauri adds no CSP header (app.security.csp is null); the page's own policy is its <meta> tag.
				if !replaced_csp {
					headers.remove(&csp);
					replaced_csp = true;
				}
				headers.append(name.clone(), value.clone());
			} else {
				headers.insert(name.clone(), value.clone());
			}
		}
	}
}

pub fn website_rules() -> Vec<Rule> {
	parse(HEADERS_FILE)
}

#[cfg(test)]
mod tests {
	use super::*;

	fn headers_for(path: &str) -> tauri::http::HeaderMap {
		let mut response = Response::new(());
		apply(&website_rules(), path, &mut response);
		response.headers().clone()
	}

	#[test]
	fn worker_scripts_get_the_strict_policy_and_isolation() {
		let h = headers_for("/_app/immutable/workers/engine.worker-abc.js");
		let csp: Vec<_> = h.get_all("content-security-policy").iter().map(|v| v.to_str().unwrap()).collect();
		assert_eq!(csp.len(), 2, "the /* frame-ancestors policy and the /_app/* strict policy");
		assert!(csp.iter().any(|p| p.contains("script-src 'self' 'wasm-unsafe-eval'") && p.contains("connect-src 'self'")));
		assert_eq!(h["cross-origin-embedder-policy"], "require-corp");
		assert_eq!(h["cross-origin-opener-policy"], "same-origin");
		assert!(h.get("cache-control").is_none(), "the app's files only change with an app update");
	}

	#[test]
	fn engine_files_and_pages() {
		let engine = headers_for("/engines/pdfjs/pdf.worker.min.mjs");
		assert!(engine.get_all("content-security-policy").iter().any(|v| v.to_str().unwrap().starts_with("default-src 'self'")));
		let page = headers_for("/convert/pdf-to-markdown/");
		let csp: Vec<_> = page.get_all("content-security-policy").iter().collect();
		assert_eq!(csp, ["frame-ancestors 'none'"], "pages carry their full policy in a <meta> tag");
		assert_eq!(page["x-content-type-options"], "nosniff");
	}
}
