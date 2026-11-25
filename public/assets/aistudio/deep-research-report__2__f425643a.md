# Executive Summary  
A Notion-like side navigation is a **fixed, collapsible TOC rail**: a slim column of section markers that expands into a full, hierarchical list of headings on hover or toggle. As the user scrolls, the rail highlights the current section’s marker. Clicking an entry smoothly scrolls to that section and updates the URL hash, temporarily suspending scroll updates so the highlight “lands” on the clicked item.  

**Implementation in brief:** Collect all headings (e.g. `<h1>–<h6>`) with unique IDs, levels and Y-offsets into a data model. Render a fixed-position rail containing a “mini TOC” (small ticks) and a hidden full TOC list. Use an **IntersectionObserver** (or CSS `scroll-target-group` with `:target-current`) to track which heading is in view and toggle the corresponding entry’s highlight. On click, call `scrollIntoView({behavior:'smooth'})`, update `location.hash`, and ignore scrollspy updates until the scroll ends. Ensure ARIA-compliance: mark the TOC container as a navigation region, give each section `tabindex="-1"` and each link `aria-current="true"` when active. See the **Component API**, **Pseudocode**, **Data Table**, and **Flowchart** below for a developer-ready spec.

## Observed UI Behavior (Notion-style TOC)  
- **Collapsed “mini TOC”:** A narrow fixed rail on the right (top-aligned) showing one small tick (“▃”) per heading, all in a neutral color. The tick for the current section is highlighted (darker).  
- **Expanded TOC:** On hover or toggle, the rail expands into a floating panel listing the full text of each heading (indented by level). The panel is scrollable if long.  
- **Highlight on scroll:** As the user scrolls the document, the marker (or list entry) for the section whose content is in view is highlighted. Only one section is highlighted at a time.  
- **Click-to-scroll:** Clicking a TOC entry scrolls smoothly to that section (usually aligning it at top) and sets the URL hash. After clicking, the scrollspy temporarily ignores intermediate scroll events so the highlight doesn’t “jump” between sections during the smooth scroll.  
- **Accessibility note:** The expandable TOC must not rely on hover alone (for touch/keyboard users). It should have an explicit toggle button or stay expanded in narrow layouts. Use `role="navigation"` or `<nav>` with `aria-label="Table of Contents"`.

## Data Model (Headings List)  
Maintain an array of heading entries extracted from the document outline. Each entry should include:  

- **`id`** (string): the element’s unique HTML `id`.  
- **`text`** (string): the heading’s visible text.  
- **`level`** (number): heading depth (e.g. 1–6 for `<h1>`–`<h6>`).  
- **`offsetY`** (number): the heading’s vertical offset from the top of the scroll container (e.g. `element.offsetTop` or computed via `getBoundingClientRect()`).  
- **`element`** (Element): reference to the DOM heading.  

This list should be rebuilt when the document changes (e.g. on load or via a `MutationObserver`) and on container resize (using a `ResizeObserver` to recalc offsets). For example:

| id            | text           | level | offsetY (px) | Notes                  |
|--------------|----------------|-------|-------------|------------------------|
| `section-1`  | Introduction   | 1     | 0           | Highlighted at top     |
| `section-2`  | Details        | 2     | 320         | Subheading of section 1|
| `section-3`  | Conclusion     | 1     | 1020        | Top-level heading      |

*Behavior:* As you scroll from `offsetY=0` to `319`, `section-1` is active; at `320`, `section-2` becomes active until near `1020`, then `section-3` becomes active.  

In code, one might do: 
```js
let headings = Array.from(document.querySelectorAll("h1, h2, …, h6"))
  .filter(el => el.id)
  .map(el => ({
    id: el.id,
    text: el.innerText.trim(),
    level: parseInt(el.tagName.substring(1)),
    offsetY: el.offsetTop,
    element: el
}));
```
Then sort `headings` by `offsetY` if not already in document order.

## Component API (Props / Events / Methods)  
Provide a reusable **TOCOutline** component/structure with the following interface:

- **Props / Options:**  
  - `headings: Array<{id:string, text:string, level:number}>` – the heading list (see Data Model).  
  - `scrollContainer: Element | Window` – element to spy on (default: `window`).  
  - `offsetMargin: number` – pixels to offset active calculation (for sticky header).  
  - `initialCollapsed: boolean` – start in collapsed (mini) state (default true).  
  - `indentOffset: number` – indentation per heading level (CSS or style).  

- **Events / Callbacks:**  
  - `onToggle(expanded: boolean)` – when the rail is expanded/collapsed.  
  - `onActiveChange(id: string)` – when a new heading becomes active (via scroll or click).  
  - `onNavigate(id: string)` – when a user clicks/taps a TOC link before scrolling.  

- **Methods:**  
  - `scrollTo(id: string): void` – programmatically scroll to the heading with smooth animation (updating URL hash).  
  - `refresh(): void` – re-calculate heading offsets (call on resize or content mutation).  
  - `focus(): void` – set keyboard focus on the TOC (optional).  
  - (In a class/API style) `toggle(expanded: boolean): void` – expand or collapse the rail.  

The component should render something like:
```html
<div class="toc-wrapper">
  <div class="toc-mini">▃▃▃▃▃▃</div>
  <nav class="toc-list">
    <a href="#section-1" data-level="1">Introduction</a>
    <a href="#section-2" data-level="2">Details</a>
    <a href="#section-3" data-level="1">Conclusion</a>
  </nav>
</div>
```
with CSS to collapse/expand between the `.toc-mini` and `.toc-list` views on hover/focus/toggle.  

> *Similar implementations:* Domternal’s `FloatingTocOutline` uses an IntersectionObserver and skip-scroll logic. Ark UI’s TOC suggests using `aria-current`, an indicator rail, and an explicit open/close for compact mode.

## Implementation Outline (Pseudocode)  
```js
// 1. Initialization: build data model of headings
function buildHeadings() {
  const elements = document.querySelectorAll("h1, h2, ..., h6");
  headings = [];
  elements.forEach(el => {
    if (!el.id) el.id = generateUniqueId();
    headings.push({
      id: el.id,
      text: el.innerText.trim(),
      level: parseInt(el.tagName.charAt(1)),
      offsetY: el.getBoundingClientRect().top + scrollContainer.scrollTop,
      element: el
    });
  });
}

// 2. Render TOC UI (collapsed mini and full list)
function renderTOC() {
  // Create rail container, mini view, and expanded list
  // Use fixed positioning (e.g. `position:fixed; top:1rem; right:1rem;`)
  // Mini: one tick per heading, default gray (`.toc-light`).
  // Full: clickable links, indented by level.
}

// 3. Scrollspy: track active heading
let activeId = null;
let ignoreScroll = false;
const observer = new IntersectionObserver((entries) => {
  if (ignoreScroll) return; 
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      const id = entry.target.id;
      setActive(id);
    }
  });
}, {
  root: scrollContainer,
  rootMargin: `-${50}% 0px -${50}% 0px`,  // center-aligned trigger
  threshold: 0
});
headings.forEach(h => observer.observe(h.element));

// Debounced scroll event fallback (if IntersectionObserver not supported)
scrollContainer.addEventListener('scroll', throttle(() => {
  if (ignoreScroll) return;
  const scrollPos = scrollContainer.scrollTop;
  // Find last heading with offsetY <= scrollPos + margin
  let found = headings.filter(h => h.offsetY <= scrollPos + offsetMargin).slice(-1)[0];
  if (found) setActive(found.id);
}, 100));

// 4. Click handler for TOC links
function onTOCClick(id) {
  ignoreScroll = true;
  // Optionally: remove focus outline, etc.
  document.getElementById(id).scrollIntoView({ behavior: 'smooth' });
  history.replaceState(null, '', `#${id}`);  // update hash
  setActive(id);
  // After scroll ends (use scrollend event or timeout), re-enable scrollSpy
  scrollContainer.addEventListener('scrollend', () => {
    ignoreScroll = false;
  }, { once: true });
}

// 5. setActive: highlight logic
function setActive(id) {
  if (activeId === id) return;
  // Remove aria-current from old link
  if (activeId) document.querySelector(`[href="#${activeId}"]`).removeAttribute('aria-current');
  // Add aria-current to new link for styling/accessibility
  const link = document.querySelector(`[href="#${id}"]`);
  link.setAttribute('aria-current', 'true');
  // Optionally update visual indicator (e.g. move a left-border bar)
  activeId = id;
  onActiveChange(id);
}
```
Key points: use `IntersectionObserver` for accuracy and performance; on fallback use a throttled `scroll` listener with `offsetTop` comparisons or binary search through the offsets.  

## Sample Heading Data & Behaviors  

| id           | text         | level | offsetY | Active When Scroll (approx) |
|-------------|--------------|-------|---------|-----------------------------|
| `intro`     | Introduction | 1     | 0       | 0px ≤ scroll < 300px        |
| `details-1` | Details      | 2     | 320     | 300px ≤ scroll < 700px      |
| `conclusion`| Conclusion   | 1     | 720     | scroll ≥ 700px              |

- **OffsetY:** e.g. from `element.getBoundingClientRect().top + scrollTop`.  
- **Active range:** the viewport range where this heading is considered “in view” (using half-window threshold or similar).  

When the user scroll position enters the range for a heading, the corresponding TOC entry is marked active (`aria-current`, special CSS) and all others cleared. Clicking a TOC link jumps to that heading’s offset (setting URL hash).  

## Accessibility (ARIA & Keyboard)  
- **Landmark:** Wrap the TOC in a `<nav aria-label="Table of Contents">` or apply `role="navigation"`. This makes it a recognized section.  
- **Focus management:** Each target section should have `tabindex="-1"` so that when a link (fragment) is clicked, the section can receive focus. Also, if using a scrollable panel instead of `body`, ensure the scroll container has `tabindex="0"` and an accessible name/role (e.g. `role="region"`).  
- **Aria attributes:** Add `aria-current="true"` on the active TOC link; this both signals screen readers and can be styled in CSS. Don’t rely on color alone—also use font-weight or an indicator (e.g. a vertical bar).  
- **Keyboard navigation:** The TOC links are naturally tabbable. If you implement a collapsible panel, provide a button (with `aria-expanded` state) to open/close it. For hierarchical headings, you may allow arrow-key navigation (ARIA `role="tree"`) but a simple nested `<ul>` with links is also acceptable. Ensure focus styles are visible on links (`:focus-visible` outline).  

## Styling & Animation Notes  
- **Positioning:** Use `position: fixed` (or `sticky` on the TOC container) at the right/top to keep it visible. Adjust `top`/`right` offsets as needed.  
- **Collapse/Expand:** In CSS, hide the full TOC (`display: none`) and only show the mini when collapsed; on hover or toggle, switch those displays. Ark UI suggests not relying on hover alone (use a button or persist in mobile layouts).  
- **Indicator:** A moving “rail” or left-border can visually track the active item. Ark UI example uses a 2px colored bar that transitions position. Ensure transitions are short (≈150ms) for snappy feel.  
- **Responsive/Virtualization:** For very large TOCs, you might virtualize the list (render only visible items) to boost performance. This is optional. For long mini-TOCs, limit max-height and make it scrollable with thin scrollbars.  

## Performance Considerations  
- **IntersectionObserver (IO):** Highly recommended. IO offloads work to the browser and is more efficient than manual scroll handlers. It also easily handles container scrolling vs page scrolling. Use `rootMargin` to control which part of the viewport triggers (e.g. center of view).  
- **Throttle/Debounce:** If IO is unavailable, throttle the `scroll` event (e.g. with `requestAnimationFrame` or a 100ms timeout) and use binary search on the sorted `offsetY` array to find the active heading efficiently.  
- **ResizeObserver:** Use it on the scroll container or content to recalc heading `offsetY` if layout changes (e.g. images load or window resizes).  
- **Memory:** Only keep the minimal heading data (id, offset). The DOM list will already handle un-rendered items if virtualized.  
- **Browser APIs:** Leverage `element.scrollIntoView({behavior: 'smooth'})` for smooth scrolling. In modern browsers, use `CSS.scrollBehavior = 'smooth'` on html/body as a global fallback. Use `history.replaceState` or `location.hash` to manage deep-links.  

## Integration Points  
- **Document Model:** If this is part of an editor or SPA, integrate with the model that knows heading IDs. Ensure headings have stable IDs (e.g. via a unique-ID extension). Update the TOC data when the content model changes (e.g. after an edit).  
- **Routing / Deep Links:** Clicking a TOC link should update the URL hash (or route) so that the state is shareable. On page load, check `location.hash` and scroll to that heading. If inside a SPA router, ensure it scrolls the correct container.  
- **Editor/Framework:** If using a framework (React/Vue/etc.), you can wrap this logic in a component. In React, a hook like `useScrollSpy` (as in [12]) can manage IntersectionObserver and state. No framework is required; vanilla JS suffices.  

## Mermaid Flowchart: Scroll-to-Heading Flow  
```mermaid
flowchart LR
  A[User clicks TOC entry] --> B[scrollToHeading(id) called]
  B --> C[Set flag: ignore scrollSpy temporarily]
  C --> D[Invoke smooth scroll to element]
  D --> E[IntersectionObserver fires as heading enters view]
  E --> F[setActive(id): highlight link & aria-current]
  D --> G{Scroll animation done?}
  G -->|Yes| H[Clear ignore flag]
  G -->|No| E
```
This flow ensures that a click immediately activates the target (via `scrollToHeading`), while the IntersectionObserver updates the highlight, and the scrollSpy flag is cleared after scrolling ends so normal scroll-based updates resume.

## Recommended Libraries / APIs  
- **IntersectionObserver API:** Core for scroll tracking. No external library needed.  
- **CSS Scroll Target (`scroll-target-group`):** For browsers that support it (Chrome ≥140+), can eliminate JS for active-link highlighting. Remember to polyfill or fallback.  
- **ResizeObserver:** To detect content/container size changes and recalc offsets.  
- **Throttling utilities:** e.g. `lodash.throttle` or `requestAnimationFrame` loops for manual scroll handlers.  
- **ARIA / Focus utils:** No specific library; follow WAI-ARIA authoring practices for navigation lists. Optionally use a UI library component (Ark UI, Radix UI, etc.) if one exists for TOC.  
- **Misc:** `element.scrollIntoView`, `history.replaceState`, and standard event listeners suffice. 

**Sources:** Notion-style TOC implementations and guidelines. These cover scrollspy techniques, CSS anchors, ARIA best practices, and performance advice.