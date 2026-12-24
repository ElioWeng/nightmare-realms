/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        serif: ['"Noto Serif SC"', '"Songti SC"', 'Georgia', 'serif'],
      },
      colors: {
        blood: { 300: '#f0a3a3', 400: '#e05252', 500: '#c81e1e', 600: '#9b1111', 900: '#3d0606' },
      },
    },
  },
  plugins: [],
};
