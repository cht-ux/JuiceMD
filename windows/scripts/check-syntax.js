'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const winRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(winRoot, '..');

const jsFiles = [
    ...fs.readdirSync(path.join(winRoot, 'src'))
        .filter(f => f.endsWith('.js'))
        .map(f => path.join(winRoot, 'src', f)),
    ...fs.readdirSync(path.join(winRoot, 'scripts'))
        .filter(f => f.endsWith('.js'))
        .map(f => path.join(winRoot, 'scripts', f)),
    ...fs.readdirSync(path.join(winRoot, 'test'))
        .filter(f => f.endsWith('.js'))
        .map(f => path.join(winRoot, 'test', f)),
    ...fs.readdirSync(path.join(repoRoot, 'Sources', 'JuiceMD', 'Resources', 'js'))
        .filter(f => f.endsWith('.js'))
        .map(f => path.join(repoRoot, 'Sources', 'JuiceMD', 'Resources', 'js', f))
];

for (const file of jsFiles) {
    execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

console.log(`Syntax OK (${jsFiles.length} JS files checked)`);
