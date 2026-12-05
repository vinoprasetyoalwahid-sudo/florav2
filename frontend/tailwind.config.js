/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        flora: {
          forest: '#162E19',
          leaf: '#65A30D',
          canvas: '#F6F8F5',
          border: '#E2E8E0',
        },
      },
    },
  },
  plugins: [],
}
