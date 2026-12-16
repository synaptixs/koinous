(() => {
  const $ = id => document.getElementById(id), root = $('geminiConnection');
  if (!root) return;
  let available = false, enabledForDiscussions = false, busy = false, controller = null;
  const button = $('checkGeminiConnection'), cancel = $('cancelGeminiConnection'), status = $('geminiConnectionStatus'), details = $('geminiConnectionDetails');
  function controls() { button.disabled = !available || busy || !!controller; cancel.hidden = !controller; cancel.disabled = !controller; root.setAttribute('aria-busy', String(!!controller)); }
  function notify() { globalThis.synqoProviderAuth.onchange?.(); }
  function row(label, value) { const term = document.createElement('dt'), text = document.createElement('dd'); term.textContent = label; text.textContent = value; details.append(term, text); }
  async function check() {
    if (!available || busy || controller) return;
    const request = new AbortController(); controller = request; details.replaceChildren();
    root.dataset.state = 'checking'; status.textContent = 'Checking your existing Antigravity login… No model prompt is sent.'; controls(); notify();
    try {
      const response = await fetch('/api/provider-auth/gemini/check', {method:'POST', headers:{'Content-Type':'application/json','X-Synqo-Auth-Check':'1'}, body:'{}', signal:request.signal});
      const result = await response.json();
      if (request.signal.aborted) throw Error('cancelled');
      if (!response.ok || result.authentication !== 'passed' || result.transport !== 'antigravity' || result.isolation !== 'passed' || result.inferencePerformed !== false || result.browserLoginStarted !== false) throw Error('unavailable');
      root.dataset.state = 'passed'; status.textContent = 'Connected using your existing Antigravity login.';
      row('Transport', 'Antigravity ' + result.version); row('Login', result.credentialSource === 'keychain' ? 'Existing account · macOS Keychain' : 'Existing account · configured profile');
      row('Isolation', 'Passed'); row('Model prompts', 'None');
      $('geminiConnectionNote').textContent = 'Authentication only. Model access and quota have not been checked.' + (enabledForDiscussions ? '' : ' Gemini is currently off for discussions; this check does not change your participants.');
    } catch {
      root.dataset.state = request.signal.aborted ? 'cancelled' : 'failed';
      status.textContent = request.signal.aborted ? 'Connection check cancelled. No discussion was started.' : 'Could not verify the existing Antigravity login. Confirm Antigravity is installed and signed in and keychain access is allowed, then try again. No new sign-in or discussion was started.';
      $('geminiConnectionNote').textContent = 'Authentication only. No model prompt is sent.';
    } finally { if (controller === request) controller = null; controls(); notify(); }
  }
  globalThis.synqoProviderAuth = {
    configure(capability) { available = capability?.available === true; enabledForDiscussions = capability?.enabledForDiscussions === true; root.hidden = !available; if (!available) controller?.abort(); controls(); },
    setBusy(value) { busy = value; controls(); },
    pending() { return !!controller; }
  };
  button.onclick = check; cancel.onclick = () => controller?.abort(); controls();
})();
