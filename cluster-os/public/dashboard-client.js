// dashboard client
var API = {
  metrics: '/api/metrics',
  startLB: '/api/start-lb',
  stopLB: '/api/kill-lb',
  addWorker: '/api/start-worker',
  removeWorker: '/api/kill-worker',
  submitJob: '/api/submit-job',
  jobResult: function(id) { return '/api/job-result/' + id; },
  cancelJob: function(id) { return '/api/cancel-job/' + id; }
};

var TuningCoefficients = {
  w_u: 1.5,
  k_t: 25,
  k_q: 20,
  alpha: 5,
  beta: 50,
  gamma: 20,
  recentJobWindow: 2000,
  maxJobAge: 10000,
  metricsUpdateInterval: 500,
  minRandomFactor: 0.8,
  maxRandomFactor: 1.2,
  maxHistoryPoints: 60,
  minThroughput: 1,
  minQueue: 2
};

function updateTuningCoefficients(newCoefficients) {
  if (typeof newCoefficients === 'object' && newCoefficients !== null) {
    var validKeys = ['w_u', 'k_t', 'k_q', 'alpha', 'beta', 'gamma', 'recentJobWindow', 
                      'maxJobAge', 'metricsUpdateInterval', 'minRandomFactor', 'maxRandomFactor',
                      'maxHistoryPoints', 'minThroughput', 'minQueue'];
    validKeys.forEach(function(key) {
      if (key in newCoefficients && typeof newCoefficients[key] === 'number') {
        TuningCoefficients[key] = newCoefficients[key];
      }
    });
    console.log('[Config] Tuning Coefficients Updated:', TuningCoefficients);
  }
}

// state
var dashboard = {
  metricsUpdateInterval: null,
  jobResultCheckInterval: null,
  currentJobId: null,
  resultHistory: [],
  utilizationHistory: [],
  throughputHistory: [],
  queueHistory: [],
  maxHistoryPoints: TuningCoefficients.maxHistoryPoints,
  lastCompletedJobsTotal: null,
  lastUpdateTime: Date.now(),
  jobSubmissions: [],
  maxJobAge: TuningCoefficients.maxJobAge,
  metricsPending: false
};

// init
document.addEventListener('DOMContentLoaded', function() {
  console.log('[Dashboard] Page loaded, initializing...');
  initializeEventListeners();
  startMetricsUpdate();
  console.log('[Dashboard] Dashboard ready - metrics polling active');
});

// event setup
function initializeEventListeners() {
  var startLbBtn = document.getElementById('start-lb');
  var stopLbBtn = document.getElementById('stop-lb');
  var addWorkerBtn = document.getElementById('add-worker');
  var removeWorkerBtn = document.getElementById('remove-worker');
  var jobForm = document.getElementById('job-form');
  var jobInput = document.getElementById('job-data');
  var clearOutputBtn = document.getElementById('clear-output');

  if (startLbBtn) startLbBtn.addEventListener('click', handleStartLB);
  if (stopLbBtn) stopLbBtn.addEventListener('click', handleStopLB);
  if (addWorkerBtn) addWorkerBtn.addEventListener('click', handleAddWorker);
  if (removeWorkerBtn) removeWorkerBtn.addEventListener('click', handleRemoveWorker);
  if (jobForm) jobForm.addEventListener('submit', handleSubmitJob);
  if (jobInput) jobInput.addEventListener('input', function() { setJobError(''); });
  document.getElementById('job-example').addEventListener('click', function() {
    jobInput.value = '[10, 20, 30]';
    setJobError('');
    jobInput.focus();
  });
  if (clearOutputBtn) clearOutputBtn.addEventListener('click', clearJobResults);

  initializeTuningControls();
  initializeDrawer('tuning');
  initializeDrawer('info');
  updateNavigation();
  window.addEventListener('hashchange', updateNavigation);
  var resizeFrame;
  window.addEventListener('resize', function() {
    window.cancelAnimationFrame(resizeFrame);
    resizeFrame = window.requestAnimationFrame(startGraphAnimation);
  });
}

function initializeDrawer(key) {
  var toggle = document.getElementById(key + '-panel-toggle');
  var close = document.getElementById(key + '-panel-close');
  var dialog = document.getElementById(key + '-side-panel');
  toggle.addEventListener('click', function() { dialog.showModal(); });
  close.addEventListener('click', function() { dialog.close(); });
  dialog.addEventListener('close', function() { toggle.focus(); });
  dialog.addEventListener('click', function(event) {
    if (event.target !== dialog) return;
    var rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
}

function updateNavigation() {
  var section = window.location.hash || '#overview';
  document.querySelectorAll('.topnav a').forEach(function(link) {
    if (link.hash === section) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
}

function initializeTuningControls() {
  var coefficientIds = ['w_u', 'k_t', 'k_q', 'alpha', 'beta', 'gamma', 'recentJobWindow', 'maxJobAge'];
  
  coefficientIds.forEach(function(id) {
    var slider = document.getElementById('tuning-' + id);
    if (slider) {
      slider.addEventListener('input', function(e) {
        handleTuningChange(id, parseFloat(e.target.value));
      });
    }
  });

  var resetBtn = document.getElementById('tuning-reset');
  if (resetBtn) {
    resetBtn.addEventListener('click', resetTuningCoefficients);
  }
}

function handleTuningChange(key, value) {
  TuningCoefficients[key] = value;
  updateTuningDisplay(key, value);
  console.log('[Tuning] Updated ' + key + ' = ' + value);
  drawHealthGraph();
  drawThroughputGraph();
  drawQueueGraph();
}

function updateTuningDisplay(key, value) {
  var displayEl = document.getElementById('tuning-' + key + '-value');
  if (displayEl) {
    displayEl.textContent = value;
  }
}

function resetTuningCoefficients() {
  var defaults = {
    w_u: 1.5,
    k_t: 25,
    k_q: 20,
    alpha: 5,
    beta: 50,
    gamma: 20,
    recentJobWindow: 2000,
    maxJobAge: 10000
  };

  Object.keys(defaults).forEach(function(key) {
    TuningCoefficients[key] = defaults[key];
    var slider = document.getElementById('tuning-' + key);
    if (slider) {
      slider.value = defaults[key];
    }
    updateTuningDisplay(key, defaults[key]);
  });

  console.log('[Tuning] Reset to defaults');
  drawHealthGraph();
  drawThroughputGraph();
  drawQueueGraph();
}

// ==================== BUTTON HANDLERS ====================

function submitControl(id, url, successMessage, failureMessage, delayed) {
  var btn = document.getElementById(id);
  var feedback = document.getElementById('control-feedback');
  setButtonLoading(btn, true);
  feedback.textContent = 'Working…';
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' } })
    .then(function(response) {
      return response.json().then(function(data) {
        if (!response.ok || data.error) throw new Error(data.error || failureMessage);
        feedback.textContent = successMessage;
        if (delayed) [300, 1000, 2000, 3500, 5000].forEach(function(ms) {
          setTimeout(updateMetrics, ms);
        });
        else updateMetrics();
      });
    })
    .catch(function(err) { feedback.textContent = failureMessage + ': ' + err.message; })
    .finally(function() { setButtonLoading(btn, false); });
}

function handleStartLB() {
  submitControl('start-lb', API.startLB, 'Load balancer started.', 'Could not start the load balancer', true);
}

function handleStopLB() {
  if (!window.confirm('Stop the load balancer? This can interrupt job processing.')) return;
  submitControl('stop-lb', API.stopLB, 'Load balancer stopped.', 'Could not stop the load balancer', false);
}

function handleAddWorker() {
  submitControl('add-worker', API.addWorker, 'Worker added. Waiting for registration…', 'Could not add a worker', true);
}

function handleRemoveWorker() {
  if (!window.confirm('Remove the most recently added worker?')) return;
  submitControl('remove-worker', API.removeWorker, 'Worker removed. Updating metrics…', 'Could not remove a worker', true);
}

function setJobError(message) {
  var error = document.getElementById('job-error');
  var input = document.getElementById('job-data');
  error.hidden = !message;
  error.textContent = message;
  if (message) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

function handleSubmitJob(event) {
  event.preventDefault();
  var input = document.getElementById('job-data');
  var jobData = input.value.trim();
  var parsedData;
  try {
    parsedData = JSON.parse(jobData);
    if (!Array.isArray(parsedData) || !parsedData.length || !parsedData.every(Number.isFinite)) {
      throw new Error('Expected a non-empty array of numbers');
    }
  } catch (err) {
    setJobError('Enter a non-empty JSON array of numbers, such as [10, 20, 30].');
    input.focus();
    return;
  }
  setJobError('');

  var btn = document.getElementById('submit-job');
  setButtonLoading(btn, true);

  var payloadSize = parsedData.length;
  var payloadSum = parsedData.reduce(function(sum, val) {
    return sum + (typeof val === 'number' ? val : 0);
  }, 0);
  var payloadMax = parsedData.reduce(function(max, val) { return Math.max(max, val); }, -Infinity);
  var intensity = (payloadSize * TuningCoefficients.alpha) + (payloadSum / TuningCoefficients.beta) + (payloadMax / TuningCoefficients.gamma);
  
  dashboard.jobSubmissions.push({
    id: 'job-' + Date.now(),
    size: payloadSize,
    sum: payloadSum,
    max: payloadMax,
    timestamp: Date.now(),
    intensity: intensity
  });
  console.log('[Job] Payload: ' + payloadSize + ' items, sum: ' + payloadSum + ', max: ' + payloadMax + ', intensity: ' + intensity.toFixed(2));

  fetch(API.submitJob, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: parsedData })
  }).then(function(response) {
    return response.json();
  }).then(function(result) {
    if (result.error) {
      addLog('Submit failed: ' + result.error);
    } else {
      dashboard.currentJobId = result.jobId;
      addLog('Job: ' + result.jobId);
      addLog('Payload size: ' + payloadSize + ' items');
      addLog('Processing...');
      input.value = '';
      startJobResultCheck();
      return;
    }
    setButtonLoading(btn, false);
  }).catch(function(err) {
    addLog('Error: ' + err.message);
    setButtonLoading(btn, false);
  });
}

// ==================== POLLING ====================

function calculatePayloadSpike() {
  var now = Date.now();
  var recentJobs = dashboard.jobSubmissions.filter(function(job) {
    return (now - job.timestamp) < TuningCoefficients.recentJobWindow;
  });
  
  dashboard.jobSubmissions = dashboard.jobSubmissions.filter(function(job) {
    return (now - job.timestamp) < TuningCoefficients.maxJobAge;
  });
  
  if (recentJobs.length === 0) return 0;
  
  var totalIntensity = recentJobs.reduce(function(sum, job) {
    return sum + job.intensity;
  }, 0);
  
  var randomFactor = TuningCoefficients.minRandomFactor + Math.random() * 
                    (TuningCoefficients.maxRandomFactor - TuningCoefficients.minRandomFactor);
  return Math.min(100, totalIntensity * randomFactor);
}

function startMetricsUpdate() {
  updateMetrics();
  dashboard.metricsUpdateInterval = setInterval(function() {
    updateMetrics();
  }, TuningCoefficients.metricsUpdateInterval);
}

function updateMetrics() {
  if (dashboard.metricsPending) return;
  dashboard.metricsPending = true;
  fetch(API.metrics)
    .then(function(response) {
      if (!response.ok) {
        throw new Error('HTTP ' + response.status);
      }
      return response.json();
    })
    .then(function(metrics) {
      updateEnvironment(metrics.environment);
      if (metrics.metricsAvailable === false) throw new Error('Load balancer metrics unavailable');
      var stopped = metrics.lbRunning === false;
      var healthy = metrics.healthyWorkers || 0;
      var total = metrics.totalWorkers || 0;
      setConnection(stopped ? 'bad' : total && healthy === total ? 'good' : 'warn',
        stopped ? 'Load balancer stopped' : !total ? 'No workers connected' : healthy === total ? 'All workers healthy' : 'Workers need attention');
      document.getElementById('circuit-status-timestamp').textContent = new Date().toLocaleTimeString('en-GB', { hour12: false });
      var healthyEl = document.getElementById('metric-healthy');
      var totalEl = document.getElementById('metric-total');
      var activeEl = document.getElementById('metric-active');
      var queuedEl = document.getElementById('metric-queued');

      var healthyVal = metrics.healthyWorkers || 0;
      var totalVal = metrics.totalWorkers || 0;
      var activeVal = metrics.activeJobs || 0;
      var queuedVal = metrics.queuedJobs || 0;

      if (healthyEl) healthyEl.textContent = String(healthyVal);
      if (totalEl) totalEl.textContent = String(totalVal);
      if (activeEl) activeEl.textContent = String(activeVal);
      if (queuedEl) queuedEl.textContent = String(queuedVal);

      var healthyTextEl = document.getElementById('text-healthy-workers');
      var totalTextEl = document.getElementById('text-total-workers');
      var activeTextEl = document.getElementById('text-active-jobs');
      var queuedTextEl = document.getElementById('text-queued-jobs');

      if (healthyTextEl) healthyTextEl.textContent = healthyVal === 1 ? 'worker' : 'workers';
      if (totalTextEl) totalTextEl.textContent = totalVal === 1 ? 'worker' : 'workers';
      if (activeTextEl) activeTextEl.textContent = activeVal === 1 ? 'job' : 'jobs';
      if (queuedTextEl) queuedTextEl.textContent = queuedVal === 1 ? 'job' : 'jobs';

      var healthStatus = document.getElementById('lb-status');
      if (healthStatus) {
        if (metrics.lbRunning === false) {
          healthStatus.textContent = 'Load Balancer Stopped';
          healthStatus.classList.remove('ready');
        } else if (metrics.healthyWorkers > 0) {
          healthStatus.textContent = 'Load balancer running';
          healthStatus.classList.add('ready');
        } else {
          healthStatus.textContent = 'Load balancer running';
          healthStatus.classList.remove('ready');
        }
      }

      var healthPercent = metrics.totalWorkers > 0 ? 
        Math.round((metrics.healthyWorkers / metrics.totalWorkers) * 100) : 0;
      var healthEl = document.getElementById('health-indicator');
      if (healthEl) {
        healthEl.textContent = healthPercent + '% health';
      }

      var loadEl = document.getElementById('load-distribution');
      if (loadEl) {
        var avgLoad = metrics.healthyWorkers > 0 ? 
          Math.round((metrics.activeJobs / metrics.healthyWorkers) * 10) / 10 : 0;
        loadEl.textContent = '~' + avgLoad + ' jobs/worker (' + metrics.activeJobs + ' total)';
      }

      var utilRatio = metrics.totalWorkers > 0 ? (metrics.activeJobs / metrics.totalWorkers) : 0;
      var payloadSpike = calculatePayloadSpike() / 100;
      var spikeBoost = payloadSpike * TuningCoefficients.w_u;
      var utilWithSpike = Math.min(100, (utilRatio * 100) + (spikeBoost * 100));
      
      dashboard.utilizationHistory.push(utilWithSpike);
      if (dashboard.utilizationHistory.length > dashboard.maxHistoryPoints) {
        dashboard.utilizationHistory.shift();
      }

      var now = Date.now();
      var timeDelta = (now - dashboard.lastUpdateTime) / 1000;
      var completedNow = dashboard.lastCompletedJobsTotal === null ? 0 :
        (metrics.completedJobsTotal || 0) - dashboard.lastCompletedJobsTotal;
      var throughput = timeDelta > 0 ? Math.max(0, completedNow / timeDelta) : 0;
      
      var payloadBoost = payloadSpike * TuningCoefficients.k_t;
      var throughputWithSpike = throughput + payloadBoost;

      dashboard.throughputHistory.push(throughputWithSpike);
      if (dashboard.throughputHistory.length > dashboard.maxHistoryPoints) {
        dashboard.throughputHistory.shift();
      }

      var baseQueue = metrics.queuedJobs || 0;
      var queueWithPayload = baseQueue + (payloadSpike * TuningCoefficients.k_q);
      
      dashboard.queueHistory.push(queueWithPayload);
      if (dashboard.queueHistory.length > dashboard.maxHistoryPoints) {
        dashboard.queueHistory.shift();
      }

      dashboard.lastCompletedJobsTotal = metrics.completedJobsTotal || 0;
      dashboard.lastUpdateTime = now;
      drawHealthGraph();
      drawThroughputGraph();
      drawQueueGraph();

      ['cpu', 'memory', 'disk'].forEach(function(key) {
        var cap = key.charAt(0).toUpperCase() + key.slice(1);
        updateBatteryIndicator(key, metrics['loadBalancer' + cap + 'Usage']);
      });

      var systemMetrics = metrics.systemMetrics || {};
      document.getElementById('process-count').textContent = Number.isFinite(systemMetrics.processes) ? systemMetrics.processes : '—';
      var network = systemMetrics.network;
      document.getElementById('network-stats').textContent = network && Number.isFinite(network.bytesIn) && Number.isFinite(network.bytesOut) ?
        (network.bytesIn / 1048576).toFixed(2) + ' MB ↓ / ' + (network.bytesOut / 1048576).toFixed(2) + ' MB ↑' : '—';

      updateCircuitBreakers(metrics.circuitBreakerStates || {}, metrics.workers || [], false);
    })
    .catch(function(err) {
      console.error('[Metrics] Fetch failed:', err.message);
      setConnection('bad', 'Metrics unavailable');
      ['metric-healthy', 'metric-total', 'metric-active', 'metric-queued', 'health-indicator',
        'load-distribution', 'process-count', 'network-stats'].forEach(function(id) {
        document.getElementById(id).textContent = '—';
      });
      var status = document.getElementById('lb-status');
      status.textContent = 'No current readings';
      status.classList.remove('ready');
      ['cpu', 'memory', 'disk'].forEach(function(key) { updateBatteryIndicator(key, null); });
      dashboard.utilizationHistory.length = dashboard.throughputHistory.length = dashboard.queueHistory.length = 0;
      dashboard.lastCompletedJobsTotal = null;
      startGraphAnimation();
      updateCircuitBreakers({}, [], true);
    })
    .finally(function() { dashboard.metricsPending = false; });
}

function updateEnvironment(environment) {
  var badge = document.getElementById('environment-label');
  if (!environment || badge.dataset.environment === environment) return;
  badge.dataset.environment = environment;
  badge.hidden = false;
  var hosted = environment === 'simulation';
  badge.textContent = hosted ? 'Hosted simulation' : 'Local cluster';
  document.getElementById('environment-description').textContent = hosted ?
    'This demo simulates workers and host metrics. State can reset when the server restarts.' :
    'Monitor worker health, trace job activity, and manage the local cluster.';
  document.getElementById('controls-note').textContent = hosted ?
    'These controls affect the shared simulation. Do not submit real data.' :
    'Manage load balancer and worker processes.';
}

function setConnection(state, label) {
  var badge = document.getElementById('connection-state');
  if (badge.textContent !== label) badge.textContent = label;
  badge.dataset.state = state;
}

function updateBatteryIndicator(type, percent) {
  var clamped = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : null;
  var fill = document.getElementById(type + '-battery-fill');
  fill.style.width = (clamped === null ? 0 : clamped) + '%';
  fill.classList.toggle('medium', clamped !== null && clamped >= 30 && clamped < 70);
  fill.classList.toggle('high', clamped !== null && clamped >= 70);
  document.getElementById(type + '-percent').textContent = clamped === null ? '—' : Math.round(clamped) + '%';
}

function updateCircuitBreakers(states, workers, unavailable) {
  var container = document.getElementById('circuit-breakers');
  var workerNames = new Map(workers.map(function(worker) { return [worker.id, worker.name]; }));
  var snapshot = JSON.stringify([states, workers.map(function(worker) { return [worker.id, worker.name]; }), unavailable]);
  if (container.dataset.snapshot === snapshot) return;
  container.dataset.snapshot = snapshot;
  var keys = Object.keys(states);
  if (!keys.length) {
    var empty = document.createElement('li');
    empty.className = 'empty-state';
    empty.textContent = unavailable ? 'Worker data unavailable.' : 'No workers connected.';
    container.replaceChildren(empty);
    return;
  }
  var rows = keys.map(function(id) {
    var row = document.createElement('li');
    row.className = 'circuit-item';
    var name = document.createElement('span');
    name.textContent = workerNames.get(id) || id;
    var state = document.createElement('span');
    state.className = 'badge circuit-status';
    state.dataset.circuit = { CLOSED: 'closed', HALF_OPEN: 'half-open', OPEN: 'open' }[states[id]] || 'unknown';
    state.textContent = state.dataset.circuit === 'unknown' ? 'Unknown' : states[id];
    row.append(name, document.createTextNode(' '), state);
    return row;
  });
  container.replaceChildren.apply(container, rows);
}

function startGraphAnimation() {
  drawHealthGraph();
  drawThroughputGraph();
  drawQueueGraph();
}

function drawHealthGraph() {
  drawTrend('health', dashboard.utilizationHistory, 100, '#7be1c5', '%', 0);
}

function drawThroughputGraph() {
  drawTrend('throughput', dashboard.throughputHistory, TuningCoefficients.minThroughput, '#a1baff', ' jobs/s', 1);
}

function drawQueueGraph() {
  drawTrend('queue', dashboard.queueHistory, TuningCoefficients.minQueue, '#f4cc8d', ' jobs', 0);
}

function drawTrend(name, samples, minimumScale, color, unit, precision) {
  var canvas = document.getElementById(name + '-graph');
  var value = document.getElementById('chart-' + name + '-value');
  value.textContent = samples.length ? samples[samples.length - 1].toFixed(precision) + unit : '—';
  var width = canvas.clientWidth;
  var height = canvas.clientHeight;
  if (!width || !height) return;
  var dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * dpr)) canvas.width = Math.round(width * dpr);
  if (canvas.height !== Math.round(height * dpr)) canvas.height = Math.round(height * dpr);
  var ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  var top = 7, bottom = height - 7, right = width - 4;
  ctx.strokeStyle = '#344361';
  ctx.lineWidth = 1;
  ctx.beginPath();
  [top, (top + bottom) / 2, bottom].forEach(function(y) { ctx.moveTo(0, y); ctx.lineTo(width, y); });
  ctx.stroke();
  if (!samples.length) return;
  var scale = Math.max.apply(null, [minimumScale].concat(samples));
  var step = right / Math.max(1, dashboard.maxHistoryPoints - 1);
  var start = right - (samples.length - 1) * step;
  var lastY = bottom;
  ctx.beginPath();
  samples.forEach(function(val, i) {
    lastY = bottom - Math.max(0, val) / scale * (bottom - top);
    if (i === 0) ctx.moveTo(start, lastY);
    else ctx.lineTo(start + i * step, lastY);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.lineTo(right, bottom);
  ctx.lineTo(start, bottom);
  ctx.closePath();
  ctx.fillStyle = color + '24';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(right, lastY, 2.5, 0, 2 * Math.PI);
  ctx.fillStyle = color;
  ctx.fill();
}

function startJobResultCheck() {
  if (dashboard.jobResultCheckInterval) {
    clearInterval(dashboard.jobResultCheckInterval);
  }

  var checkCount = 0;
  var maxChecks = 20;

  dashboard.jobResultCheckInterval = setInterval(function() {
    checkCount++;

    if (checkCount > maxChecks) {
      addLog('Still waiting for a result. The job may still be queued.');
      finishJobCheck();
      return;
    }

    if (!dashboard.currentJobId) return;

    fetch(API.jobResult(dashboard.currentJobId)).then(function(response) {
      return response.json();
    }).then(function(job) {
      if (job.result) {
        addLog('Job completed');
        var resultStr = Array.isArray(job.result)
          ? '[' + job.result.join(', ') + ']'
          : JSON.stringify(job.result);
        addLog('Result: ' + resultStr);
        dashboard.resultHistory.push({
          input: job.data,
          output: job.result,
          timestamp: new Date().toLocaleTimeString()
        });
        finishJobCheck();
      } else if (job.status === 'failed' || job.status === 'cancelled') {
        addLog('Job ' + job.status + (job.error ? ': ' + job.error : ''));
        finishJobCheck();
      }
    }).catch(function(err) {
      console.error('Error checking job result:', err);
    });
  }, 500);
}

function finishJobCheck() {
  clearInterval(dashboard.jobResultCheckInterval);
  dashboard.jobResultCheckInterval = null;
  setButtonLoading(document.getElementById('submit-job'), false);
}

// ==================== UTILITY FUNCTIONS ====================

function addLog(message, type = 'info') {
  const terminal = document.getElementById('job-results');
  if (!terminal) return;

  const timestamp = new Date().toLocaleTimeString();
  const prefix = `[${timestamp}]`;

  const newLine = `${prefix} ${message}\n`;
  if (!terminal.dataset.hasOutput) {
    terminal.replaceChildren();
    terminal.dataset.hasOutput = 'true';
  }
  terminal.append(document.createTextNode(newLine));
  terminal.scrollTop = terminal.scrollHeight;
}

function clearJobResults() {
  const terminal = document.getElementById('job-results');
  if (terminal) {
    terminal.textContent = 'Ready to submit jobs…';
    delete terminal.dataset.hasOutput;
  }
}

function setButtonLoading(button, isLoading) {
  button.disabled = isLoading;
  button.setAttribute('aria-busy', String(isLoading));
  if (!button.dataset.originalText) button.dataset.originalText = button.textContent.trim();
  button.textContent = isLoading ? 'Working…' : button.dataset.originalText;
}

// cleanup on page unload
window.addEventListener('beforeunload', function() {
  if (dashboard.metricsUpdateInterval) {
    clearInterval(dashboard.metricsUpdateInterval);
  }
  if (dashboard.jobResultCheckInterval) {
    clearInterval(dashboard.jobResultCheckInterval);
  }
});