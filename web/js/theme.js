// Apply the saved theme before first paint (external file: extension pages forbid inline scripts).
try { const t = localStorage.getItem('pyre.theme'); if (t) document.documentElement.dataset.theme = t; } catch {}
