//! "About Univerter": AppKit's standard About panel with clickable credits (website, source, Buy Me a Coffee). Tauri's
//! predefined About item can only show plain-text credits on macOS, so the app builds the credits itself. Links open in
//! the default browser (the About panel's text view hands them to NSWorkspace).
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{AnyThread, MainThreadMarker};
use objc2_app_kit::{
	NSAboutPanelOptionCredits, NSApplication, NSColor, NSFont, NSFontAttributeName, NSForegroundColorAttributeName,
	NSLinkAttributeName, NSMutableParagraphStyle, NSParagraphStyleAttributeName, NSTextAlignment,
};
use objc2_foundation::{NSDictionary, NSMutableAttributedString, NSRange, NSString, NSURL};

/// The credits text and, for each link, its UTF-16 range in that text (AppKit ranges count UTF-16 units).
pub fn credits(blurb: &str, links: &[(&str, &str)]) -> (String, Vec<(usize, usize, String)>) {
	let mut text = format!("{blurb}\n\n");
	let mut ranges = Vec::new();
	for (i, (label, url)) in links.iter().enumerate() {
		if i > 0 {
			text.push_str("  ·  ");
		}
		let start = text.encode_utf16().count();
		text.push_str(label);
		ranges.push((start, label.encode_utf16().count(), (*url).to_string()));
	}
	(text, ranges)
}

pub fn show(blurb: &str, links: &[(&str, &str)]) {
	let Some(mtm) = MainThreadMarker::new() else { return };
	let (text, ranges) = credits(blurb, links);
	let all = NSRange::new(0, text.encode_utf16().count());
	let s = NSMutableAttributedString::initWithString(NSMutableAttributedString::alloc(), &NSString::from_str(&text));
	let style = NSMutableParagraphStyle::new();
	style.setAlignment(NSTextAlignment::Center);
	unsafe {
		s.addAttribute_value_range(NSFontAttributeName, &NSFont::systemFontOfSize(11.0), all);
		s.addAttribute_value_range(NSForegroundColorAttributeName, &NSColor::secondaryLabelColor(), all);
		s.addAttribute_value_range(NSParagraphStyleAttributeName, &style, all);
		for (start, len, url) in &ranges {
			if let Some(u) = NSURL::URLWithString(&NSString::from_str(url)) {
				s.addAttribute_value_range(NSLinkAttributeName, &u, NSRange::new(*start, *len));
			}
		}
	}
	let credits: Retained<AnyObject> = s.into();
	let options = NSDictionary::from_retained_objects(&[unsafe { NSAboutPanelOptionCredits }], &[credits]);
	unsafe { NSApplication::sharedApplication(mtm).orderFrontStandardAboutPanelWithOptions(&options) };
}

#[cfg(test)]
mod tests {
	#[test]
	fn link_ranges_count_utf16_units() {
		let (text, ranges) = super::credits("Free — private", &[("Website", "https://a"), ("Buy Me a Coffee", "https://b")]);
		let utf16: Vec<u16> = text.encode_utf16().collect();
		for ((start, len, _), label) in ranges.iter().zip(["Website", "Buy Me a Coffee"]) {
			assert_eq!(String::from_utf16(&utf16[*start..start + len]).unwrap(), label);
		}
	}

	#[test]
	fn donate_url_comes_from_site_ts() {
		let site = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../../web/src/lib/site.ts")).unwrap();
		assert!(site.contains(&format!("export const DONATE_URL = '{}';", env!("UNIVERTER_DONATE_URL"))));
	}
}
