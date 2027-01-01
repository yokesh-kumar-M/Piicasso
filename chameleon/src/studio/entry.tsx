import { createRoot } from "react-dom/client";
import { StudioApp } from "./main";
import { startHealthChecks } from "./health";

const stop = startHealthChecks();
if (import.meta.hot) import.meta.hot.dispose(stop);

createRoot(document.getElementById("root")!).render(<StudioApp />);
