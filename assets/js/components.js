class StockBackButton extends HTMLElement {
  connectedCallback() {
    const link = document.createElement("a");
    link.className = "icon-back";

    for (const name of ["id", "href", "aria-label", "title"]) {
      const value = this.getAttribute(name);
      if (value !== null) link.setAttribute(name, value);
    }

    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = '<path d="M15 18 9 12l6-6M9 12h11"/>';
    const label = document.createElement("span");
    label.textContent = this.getAttribute("label") || "رجوع";

    link.append(icon, label);
    this.replaceWith(link);
  }
}

if (!customElements.get("stock-back-button")) {
  customElements.define("stock-back-button", StockBackButton);
}
