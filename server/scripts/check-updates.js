import { repoUpdater } from '../updater.js';

console.log('Checking upstream updates from https://github.com/Sanuu7/AndroidHarness...');

try {
  const status = await repoUpdater.checkUpdates();
  console.log('----------------------------------------------------');
  console.log(`Repository:        ${status.repoUrl}`);
  console.log(`Local Commit:      ${status.localShortSha}`);
  console.log(`Latest Upstream:   ${status.latestRemoteShortSha}`);
  console.log(
    `Update Available:  ${status.hasUpdate ? 'YES (' + status.commitsBehind + ' commits behind)' : 'NO (Up to date)'}`,
  );
  console.log('----------------------------------------------------');

  if (status.latestCommit) {
    console.log(`Latest Commit Title: ${status.latestCommit.title}`);
    console.log(`Author:              ${status.latestCommit.author}`);
    console.log(`Date:                ${status.latestCommit.date}`);
  }

  if (process.argv.includes('--sync') && status.hasUpdate) {
    console.log('\nPulling latest changes from upstream...');
    const syncRes = await repoUpdater.syncUpstream();
    console.log('Sync successful:', syncRes.output);
  }
} catch (err) {
  console.error('Failed to check updates:', err.message);
  process.exit(1);
}
