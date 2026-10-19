/** Opens the browser's print dialog for a standalone HTML page (choose "Save as PDF" there), without leaving the app. */
export function printHtml(html: string) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  frame.onload = () => {
    const w = frame.contentWindow;
    if (!w) { frame.remove(); return; }
    w.addEventListener('afterprint', () => frame.remove());
    w.focus(); w.print();
    setTimeout(() => frame.remove(), 120_000); // browsers that never fire afterprint
  };
  frame.srcdoc = html;
  document.body.append(frame);
}
