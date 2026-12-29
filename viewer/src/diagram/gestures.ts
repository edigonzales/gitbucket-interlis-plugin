interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

interface Press {
  pointer: number;
  x: number;
  y: number;
  origin: Viewport;
  target?: string;
  dragging: boolean;
}

// Delay selection until release. The same gesture pans the viewport regardless
// of whether it started on the background, a node, a member or an edge.
export function bindViewportGestures(
  canvas: HTMLElement,
  viewport: () => Viewport,
  change: (view: Viewport) => void,
  navigate: (id: string) => void,
) {
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  let press: Press | undefined;

  canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 || !(event.target instanceof SVGElement)) return;
      const graph = event.target.closest<SVGSVGElement>("svg.sprotty-graph");
      if (!graph) return;
      // Suppress compatibility mouse events before Sprotty can select on press.
      event.preventDefault();
      if (press || !event.isPrimary) return;
      graph.focus({ preventScroll: true });
      canvas.setPointerCapture(event.pointerId);
      press = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        origin: viewport(),
        target:
          event.target.closest<SVGElement>("[data-element-id]")?.dataset
            .elementId,
        dragging: false,
      };
    },
    options,
  );

  function move(event: PointerEvent) {
    if (!press || press.pointer !== event.pointerId) return;
    const dx = event.clientX - press.x;
    const dy = event.clientY - press.y;
    if (!press.dragging) {
      if (Math.hypot(dx, dy) <= 3) return;
      press.dragging = true;
      canvas.classList.add("ili-panning");
    }
    const { x, y, zoom } = press.origin;
    change({ x: x - dx / zoom, y: y - dy / zoom, zoom });
  }
  function reset() {
    press = undefined;
    canvas.classList.remove("ili-panning");
  }
  function cancel(event: PointerEvent) {
    if (press?.pointer === event.pointerId) reset();
  }
  canvas.addEventListener("pointermove", move, options);
  canvas.addEventListener(
    "pointerup",
    (event) => {
      if (!press || press.pointer !== event.pointerId) return;
      move(event);
      const { dragging, target } = press;
      reset();
      if (!dragging && target) navigate(target);
    },
    options,
  );
  canvas.addEventListener("pointercancel", cancel, options);
  canvas.addEventListener("lostpointercapture", cancel, options);
  return () => {
    events.abort();
    reset();
  };
}
