// The application entry lives at the deployment root, even for a deep link.
export const baseURL = new URL(/* @vite-ignore */ import.meta.env.DEV ? '/' : './', import.meta.url)
