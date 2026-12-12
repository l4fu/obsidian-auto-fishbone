/** Browser-only PNG / PDF export — no network, no external service. */
export class Exporter {
  static async png(container: HTMLElement, filename: string): Promise<boolean> {
    const canvasEl = container.querySelector(".ob-bone-canvas") as HTMLElement | null;
    if (!canvasEl) return false;

    const width = canvasEl.offsetWidth || 3200;
    const height = canvasEl.offsetHeight || 1200;
    const clone = canvasEl.cloneNode(true) as HTMLElement;
    this.inlineStyles(canvasEl, clone);

    const wrapper = document.createElement("div");
    wrapper.appendChild(clone);
    const xhtml = new XMLSerializer().serializeToString(wrapper);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<foreignObject x="0" y="0" width="${width}" height="${height}">` +
      `<div xmlns="http://www.w3.org/1999/xhtml">${xhtml}</div>` +
      `</foreignObject></svg>`;

    const source = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const sourceUrl = URL.createObjectURL(source);
    try {
      const image = new Image();
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("SVG rasterization failed"));
        image.src = sourceUrl;
      });

      const output = document.createElement("canvas");
      output.width = width * 2;
      output.height = height * 2;
      const context = output.getContext("2d");
      if (!context) return false;
      context.scale(2, 2);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);

      const png = await new Promise<Blob | null>((resolve) =>
        output.toBlob(resolve, "image/png"),
      );
      if (!png) return false;
      this.download(png, `${filename}.png`);
      return true;
    } finally {
      URL.revokeObjectURL(sourceUrl);
    }
  }

  static pdf(container: HTMLElement, filename: string): boolean {
    const canvasEl = container.querySelector(".ob-bone-canvas") as HTMLElement | null;
    if (!canvasEl) return false;

    const clone = canvasEl.cloneNode(true) as HTMLElement;
    this.inlineStyles(canvasEl, clone);
    // Escape the user-supplied topic before embedding it in markup.
    const safeTitle = filename
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
    const html =
      '<!doctype html><html><head><meta charset="utf-8">' +
      `<title>${safeTitle}</title>` +
      "<style>@page{size:landscape;margin:10mm}body{margin:0}" +
      ".ob-bone-canvas{margin:0 auto;box-shadow:none;border:none}</style>" +
      `</head><body>${clone.outerHTML}</body></html>`;

    // Open the print view from a Blob URL instead of document.write: writing
    // into a foreign document is both unsafe and disallowed by Obsidian's
    // plugin guidelines (obsidianmd/no-unsafe-dom-api).
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const printUrl = URL.createObjectURL(blob);
    const windowRef = window.open(printUrl, "_blank");
    if (!windowRef) {
      URL.revokeObjectURL(printUrl);
      return false;
    }
    window.setTimeout(() => {
      windowRef.print();
      // Give the print dialog time to read the document before releasing it.
      window.setTimeout(() => URL.revokeObjectURL(printUrl), 60_000);
    }, 300);
    return true;
  }

  private static inlineStyles(source: HTMLElement, target: HTMLElement): void {
    const originals: HTMLElement[] = [source, ...Array.from(source.querySelectorAll<HTMLElement>("*"))];
    const clones: HTMLElement[] = [target, ...Array.from(target.querySelectorAll<HTMLElement>("*"))];
    const properties = [
      "color",
      "background-color",
      "border",
      "border-radius",
      "font-size",
      "font-weight",
      "line-height",
      "padding",
      "width",
      "height",
      "position",
      "left",
      "top",
      "transform",
      "box-shadow",
      "white-space",
      "box-sizing",
      "display",
      "opacity",
    ];
    originals.forEach((element, index) => {
      const clone = clones[index];
      if (!clone) return;
      const computed = window.getComputedStyle(element);
      const declarations = properties
        .map((property) => `${property}:${computed.getPropertyValue(property)}`)
        .join(";");
      clone.setAttribute("style", declarations);
    });
  }

  private static download(blob: Blob, filename: string): void {
    const anchor = document.createElement("a");
    const url = URL.createObjectURL(blob);
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
