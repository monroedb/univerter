// Applies a saved theme override before first paint (no inline script, so the CSP stays strict).
try {
	var t = localStorage.getItem('univerter:theme');
	if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch (e) {}
