import { $, $$, el } from "./dom.js";

const pages = new Map();
let current = null;
const trail = [];
let place = -1;
const MAX_TRAIL = 50;

export function register(page) {
  pages.set(page.id, page);
}

export function currentPage() {
  return current;
}

function sameStop(a, b) {
  return a && b && a.id === b.id && JSON.stringify(a.params) === JSON.stringify(b.params);
}

function remember(id, params) {
  const stop = { id, params, scroll: 0 };
  if (trail[place]) {
    trail[place].scroll = $("#content").scrollTop;
  }
  if (sameStop(trail[place], stop)) {
    return;
  }
  trail.splice(place + 1);
  trail.push(stop);
  if (trail.length > MAX_TRAIL) {
    trail.shift();
  }
  place = trail.length - 1;
}

function travel(step) {
  const target = trail[place + step];
  if (!target) {
    return;
  }
  trail[place].scroll = $("#content").scrollTop;
  place += step;
  open(target.id, target.params);
  const content = $("#content");
  requestAnimationFrame(() => requestAnimationFrame(() => (content.scrollTop = target.scroll)));
}

export const back = () => travel(-1);
export const forward = () => travel(1);

export function show(id, params = {}) {
  if (!pages.has(id)) {
    return;
  }
  remember(id, params);
  open(id, params);
}

function open(id, params) {
  const page = pages.get(id);

  if (!page.root) {
    page.root = el("section", { class: `page ${page.fill ? "fill" : ""}`, id: `page-${id}` });
    $("#content").append(page.root);
    page.build(page.root);
  }

  for (const other of pages.values()) {
    other.root?.classList.toggle("active", other === page);
  }
  for (const button of $$("nav button")) {
    button.classList.toggle("active", button.dataset.page === (page.nav || page.id));
  }

  current = page;
  $("#content").scrollTop = 0;
  page.show?.(params);
}

document.addEventListener("mousedown", (event) => {
  if (event.button === 3 || event.button === 4) {
    event.preventDefault();
  }
});

document.addEventListener("mouseup", (event) => {
  if (event.button === 3 || event.button === 4) {
    event.preventDefault();
    travel(event.button === 3 ? -1 : 1);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    event.preventDefault();
    travel(event.key === "ArrowLeft" ? -1 : 1);
    return;
  }
  const typing = event.target.closest?.("input, textarea, select");
  if (!typing && current?.onKey) {
    current.onKey(event);
  }
});
