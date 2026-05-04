/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./src/**/*.{eze,html,ts,js}",
    "./public/**/*.html",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
