const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`Node.js 22.13 or newer is required (found ${process.versions.node}). Download it from https://nodejs.org/`);
  process.exit(1);
}

await import('./main.js');
