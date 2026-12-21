import { onRequestGet as __api_hours_js_onRequestGet } from "C:\\Users\\mille\\OneDrive\\Desktop\\web\\functions\\api\\hours.js"
import { onRequestPost as __api_hours_js_onRequestPost } from "C:\\Users\\mille\\OneDrive\\Desktop\\web\\functions\\api\\hours.js"

export const routes = [
    {
      routePath: "/api/hours",
      mountPath: "/api",
      method: "GET",
      middlewares: [],
      modules: [__api_hours_js_onRequestGet],
    },
  {
      routePath: "/api/hours",
      mountPath: "/api",
      method: "POST",
      middlewares: [],
      modules: [__api_hours_js_onRequestPost],
    },
  ]