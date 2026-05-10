module.exports = {
  content: [
    "./src/**/*.{ts,tsx,css,tid}",
    "./src/wiki/template-src/**/*.{ts,tsx,css,tid}",
  ],
  theme: {
    extend: {},
  },
  plugins: [require("tailwindcss-animate")],
};
