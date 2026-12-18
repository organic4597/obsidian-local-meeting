import {defineConfig,globalIgnores} from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';
import js from '@eslint/js';
const website = ['site/**/*.js'];
export default defineConfig([
 globalIgnores(['node_modules/**','dist/**','dist-experimental/**','**/.build/**','tests/**','scripts/**','.venv/**','.venv-*/**','work/**','docs/**','esbuild.config.mjs','eslint.config.mjs']),
 // Static Pages scripts run in a browser, outside the Obsidian TypeScript project.
 {ignores:website, extends:obsidianmd.configs.recommended, languageOptions:{parserOptions:{projectService:true}}},
 {files:website, extends:[js.configs.recommended], languageOptions:{globals:{
   document:'readonly',location:'readonly',history:'readonly',URL:'readonly',localStorage:'readonly',
 }}},
]);
