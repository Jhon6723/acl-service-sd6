/** Internal liveness only; never probes OCR or other remote dependencies. */
async function checkLiveness() {
  const port = process.env.PORT || '3000';
  const response = await fetch(`http://127.0.0.1:${port}/health/live`, {
    signal: AbortSignal.timeout(2_000),
    redirect: 'error',
  });
  if (response.status !== 200) {
    throw new Error(`liveness returned HTTP ${response.status}`);
  }
  const body = await response.json();
  if (body?.status !== 'up') {
    throw new Error('liveness did not report status up');
  }
}

if (require.main === module) {
  checkLiveness().catch((error) => {
    console.error(`ACL liveness failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { checkLiveness };
