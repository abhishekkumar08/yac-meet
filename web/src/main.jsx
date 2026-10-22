import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { NotificationProvider, ThemeProvider } from "@kasumi/ui";
import "@kasumi/ui/font";
import "@/index.css";
import "@/brand/theme.css";
import { App } from "@/App.jsx";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ThemeProvider defaultMaterial="solid" storageKey="yac-meet-theme">
      <NotificationProvider>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </NotificationProvider>
    </ThemeProvider>
  </React.StrictMode>,
);
