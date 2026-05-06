// import {defineConfig} from 'vite';
// import path from 'path';

// export default defineConfig({
//   // إعدادات بسيطة جداً لخدمة ملفات HTML/JS/CSS مباشرة
//   server: {
//     port: 3000,
//     host: '0.0.0.0',
//     hmr: false // إيقاف التحديث التلقائي لتجنب المشاكل في هذه البيئة
//   },
//   build: {
//     outDir: 'dist',
//   },
//   resolve: {
//     alias: {
//       '@': path.resolve(__dirname, '.'),
//     },
//   },
//   // تعريف متغير البيئة بشكل مباشر ليكون متاحاً في المتصفح
//   define: {
//     'process.env.GEMINI_API_KEY': JSON.stringify(process.env.GEMINI_API_KEY),
//   }
// });
