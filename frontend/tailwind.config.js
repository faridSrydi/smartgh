import colors from "tailwindcss/colors";
/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      fontWeight: { bold: "600", extrabold: "700" },
      colors: { teal: colors.green, slate: colors.zinc, brand: colors.green, pine: "#0f2a22", lime: "#c8ee5a" },
    },
  },
  plugins: [],
};
