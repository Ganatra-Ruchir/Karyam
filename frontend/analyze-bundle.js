#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

// Read package.json
const packagePath = path.join(__dirname, '../package.json');
const packageJson = JSON.parse(fs.readFileSync(packagePath, 'utf8'));

// Dependencies that might be unused or redundant
const potentiallyUnused = [
  'map', // Likely unused - generic name
  'bcryptjs', // Should be backend only
  'jsonwebtoken', // Should be backend only  
  'mongodb', // Should be backend only
  'mongoose', // Should be backend only
  'react-toastify', // Redundant with react-hot-toast
];

// Check for large dependencies that could be optimized
const largeDependencies = [
  'framer-motion', // Consider lazy loading
  'recharts', // Consider lazy loading
  'gantt-task-react', // Consider lazy loading
];

console.log('🔍 Bundle Analysis Report\n');

console.log('❌ Potentially Unused Dependencies:');
potentiallyUnused.forEach(dep => {
  if (packageJson.dependencies[dep]) {
    console.log(`  - ${dep}: ${packageJson.dependencies[dep]}`);
  }
});

console.log('\n📦 Large Dependencies (Consider Lazy Loading):');
largeDependencies.forEach(dep => {
  if (packageJson.dependencies[dep]) {
    console.log(`  - ${dep}: ${packageJson.dependencies[dep]}`);
  }
});

console.log('\n✅ Optimization Recommendations:');
console.log('  1. Remove backend-only dependencies (bcryptjs, jsonwebtoken, mongodb, mongoose)');
console.log('  2. Remove redundant toast library (react-toastify vs react-hot-toast)');
console.log('  3. Lazy load heavy components (charts, gantt, animations)');
console.log('  4. Use dynamic imports for route-specific components');
console.log('  5. Consider replacing heavy libraries with lighter alternatives');

// Generate optimized package.json
const optimizedDeps = { ...packageJson.dependencies };
potentiallyUnused.forEach(dep => {
  if (optimizedDeps[dep] && ['bcryptjs', 'jsonwebtoken', 'mongodb', 'mongoose', 'map', 'react-toastify'].includes(dep)) {
    delete optimizedDeps[dep];
  }
});

const optimizedPackage = {
  ...packageJson,
  dependencies: optimizedDeps
};

console.log('\n💾 Optimized package.json preview:');
console.log(`Original dependencies: ${Object.keys(packageJson.dependencies).length}`);
console.log(`Optimized dependencies: ${Object.keys(optimizedDeps).length}`);
console.log(`Removed: ${Object.keys(packageJson.dependencies).length - Object.keys(optimizedDeps).length} dependencies`);