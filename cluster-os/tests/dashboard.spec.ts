import { test, expect, type Route } from '@playwright/test';
import { DashboardPage } from './pages/dashboard.page';

test.describe('ClusterOS Dashboard', () => {
  let dashboard: DashboardPage;

  test.beforeEach(async ({ page }) => {
    dashboard = new DashboardPage(page);
    await dashboard.goto();
  });

  test.describe('Page Load', () => {
    test('should load dashboard successfully', async ({ page }) => {
      await expect(page).toHaveTitle('ClusterOS Dashboard');
      
      // Verify main sections are visible
      await expect(page.locator('.panel-header h2', { hasText: 'System Controls' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Cluster Metrics', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Worker Health', exact: true })).toBeVisible();
      await expect(page.locator('.panel-header h2', { hasText: 'Submit Job' })).toBeVisible();
    });

    test('should display all metric cards', async () => {
      // Verify metric headers
      await expect(dashboard.page.locator('.metric-header', { hasText: 'Healthy' })).toBeVisible();
      await expect(dashboard.page.locator('.metric-header', { hasText: 'Total' })).toBeVisible();
      await expect(dashboard.page.locator('.metric-header', { hasText: 'Active' })).toBeVisible();
      await expect(dashboard.page.locator('.metric-header', { hasText: 'Queued' })).toBeVisible();
    });
  });

  test.describe('Metrics Display', () => {
    test('should display metric values as numbers', async () => {
      await dashboard.waitForMetricsUpdate();
      
      const healthy = await dashboard.getHealthyWorkersCount();
      const total = await dashboard.getTotalWorkersCount();
      const active = await dashboard.getActiveJobsCount();
      const queued = await dashboard.getQueuedJobsCount();
      
      // All should be non-negative numbers
      expect(healthy).toBeGreaterThanOrEqual(0);
      expect(total).toBeGreaterThanOrEqual(0);
      expect(active).toBeGreaterThanOrEqual(0);
      expect(queued).toBeGreaterThanOrEqual(0);
      
      // Healthy should never exceed total
      expect(healthy).toBeLessThanOrEqual(total);
    });

    test('should update metrics periodically', async () => {
      await dashboard.waitForMetricsUpdate();
      
      const firstActive = await dashboard.getActiveJobsCount();
      
      // Wait a bit and check metrics are still responsive
      await dashboard.page.waitForTimeout(1000);
      const secondActive = await dashboard.getActiveJobsCount();
      
      // Metrics should update without errors
      expect(typeof secondActive).toBe('number');
    });

    test('should display load distribution', async () => {
      await dashboard.waitForMetricsUpdate();
      
      const loadDist = await dashboard.getLoadDistribution();
      expect(loadDist).toBeTruthy();
      expect(loadDist).toContain('jobs/worker');
    });

    test('should display health indicator', async () => {
      await dashboard.waitForMetricsUpdate();
      
      const health = await dashboard.getHealthIndicator();
      expect(health).toBeTruthy();
      expect(health).toMatch(/\d+%\s+health/);
    });
  });

  test.describe('Circuit Breaker Panel', () => {
    test('should display circuit breaker section', async () => {
      await expect(
        dashboard.page.getByRole('heading', { name: 'Worker Health', exact: true })
      ).toBeVisible();
    });

    test('should show circuit breaker state indicators', async () => {
      // Verify the legend is displayed
      await expect(
        dashboard.page.getByText('Closed · Healthy', { exact: true })
      ).toBeVisible();
      await expect(
        dashboard.page.getByText('Half-open · Recovering', { exact: true })
      ).toBeVisible();
      await expect(
        dashboard.page.getByText('Open · Failed', { exact: true })
      ).toBeVisible();
    });

    test('should retrieve circuit breaker states', async () => {
      await dashboard.waitForMetricsUpdate();
      
      const states = await dashboard.getCircuitBreakerStates();
      
      // Even if no workers, should return a Map
      expect(states).toBeInstanceOf(Map);
      
      // All states should be valid
      for (const [workerId, state] of states) {
        expect(['CLOSED', 'OPEN', 'HALF_OPEN']).toContain(state);
      }
    });

    test('should display timestamp', async ({ page }) => {
      await dashboard.waitForMetricsUpdate();

      const timestamp = page.locator('#circuit-status-timestamp');
      await expect(timestamp).toBeVisible();
      
      const timeText = await timestamp.textContent();
      expect(timeText).toMatch(/\d{2}:\d{2}:\d{2}/);
    });
  });

  test.describe('Job Submission UI', () => {
    test('should display job submission form', async ({ page }) => {
      await expect(page.locator('text=Job Payload (JSON Array)')).toBeVisible();
      await expect(page.locator('#job-data')).toBeVisible();
      await expect(page.locator('#submit-job')).toBeVisible();
    });

    test('should show job results section', async ({ page }) => {
      const resultsSection = page.locator('text=Results');
      await expect(resultsSection).toBeVisible();
      
      const terminal = page.locator('#job-results');
      await expect(terminal).toBeVisible();
    });

    test('should display example payload', async ({ page }) => {
      const example = page.getByRole('button', { name: 'Use [10, 20, 30]', exact: true });
      await expect(example).toBeVisible();
    });

    test('should have clear button', async ({ page }) => {
      const clearBtn = page.locator('#clear-output');
      await expect(clearBtn).toBeVisible();
    });
  });

  test.describe('Control Buttons', () => {
    test('should display load balancer controls', async ({ page }) => {
      const startLbBtn = page.locator('#start-lb');
      const stopLbBtn = page.locator('#stop-lb');
      
      await expect(startLbBtn).toBeVisible();
      await expect(stopLbBtn).toBeVisible();
    });

    test('should display worker controls', async ({ page }) => {
      const addWorkerBtn = page.locator('#add-worker');
      const removeWorkerBtn = page.locator('#remove-worker');
      
      await expect(addWorkerBtn).toBeVisible();
      await expect(removeWorkerBtn).toBeVisible();
    });

    test('control buttons should be clickable', async ({ page }) => {
      const startLbBtn = page.locator('#start-lb');
      
      await expect(startLbBtn).toBeEnabled();
    });

    test('add worker and remove worker buttons should update cluster metric cards', async () => {
      await dashboard.waitForMetricsUpdate();

      const initialHealthy = await dashboard.getHealthyWorkersCount();
      const initialTotal = await dashboard.getTotalWorkersCount();

      await dashboard.addWorker();
      await dashboard.waitForTotalWorkers(initialTotal + 1, 20000);
      await dashboard.waitForHealthyWorkers(initialHealthy + 1, 20000);

      await expect.poll(async () => ({
        healthy: await dashboard.getHealthyWorkersCount(),
        total: await dashboard.getTotalWorkersCount(),
      }), {
        timeout: 20000,
      }).toEqual({
        healthy: initialHealthy + 1,
        total: initialTotal + 1,
      });

      await dashboard.removeWorker();
      await dashboard.waitForTotalWorkers(initialTotal, 20000);
      await expect.poll(async () => ({
        healthy: await dashboard.getHealthyWorkersCount(),
        total: await dashboard.getTotalWorkersCount(),
      }), {
        timeout: 20000,
      }).toEqual({
        healthy: initialHealthy,
        total: initialTotal,
      });
    });
  });

  test.describe('Responsive Design', () => {
    test('should be responsive on mobile', async ({ page }) => {
      // Set mobile viewport
      await page.setViewportSize({ width: 375, height: 667 });
      
      // Key elements should still be visible
      await expect(page.getByRole('heading', { name: 'Cluster Metrics', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Worker Health', exact: true })).toBeVisible();
    });

    test('should be responsive on tablet', async ({ page }) => {
      // Set tablet viewport
      await page.setViewportSize({ width: 768, height: 1024 });
      
      await expect(page.getByRole('heading', { name: 'Cluster Metrics', exact: true })).toBeVisible();
    });

    test('should be responsive on desktop', async ({ page }) => {
      // Set desktop viewport
      await page.setViewportSize({ width: 1920, height: 1080 });
      
      await expect(page.getByRole('heading', { name: 'Cluster Metrics', exact: true })).toBeVisible();
    });
  });

  test.describe('Info Panel', () => {
    test('opens architecture by name and returns keyboard focus on Escape', async ({ page }) => {
      const trigger = page.getByRole('button', { name: 'Architecture', exact: true });
      const panel = page.getByRole('dialog', { name: 'Architecture & Key Concepts' });
      await expect(panel).toBeHidden();
      await trigger.click();
      await expect(panel).toBeVisible();
      for (const name of ['Load Balancer Kernel', 'Failure Detection', 'Circuit Breaker', 'Job Aggregation']) {
        await expect(panel.getByRole('heading', { name, exact: true })).toBeVisible();
      }
      await expect(panel.getByRole('button', { name: 'Close architecture' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await expect(trigger).toBeFocused();
    });

    test('tuning sliders have accessible labels and can be reset', async ({ page }) => {
      await page.getByRole('button', { name: 'Tuning', exact: true }).click();
      const panel = page.getByRole('dialog', { name: 'Dynamic Tuning' });
      const slider = panel.getByRole('slider', { name: 'w_u (Utilization Weight)' });
      await expect(slider).toHaveValue('1.5');
      await slider.focus();
      await page.keyboard.press('ArrowRight');
      await expect(slider).toHaveValue('1.6');
      await panel.getByRole('button', { name: 'Reset to Defaults' }).click();
      await expect(slider).toHaveValue('1.5');
    });
  });

  test('validates the payload inline and fills the example', async ({ page }) => {
    const input = page.getByRole('textbox', { name: 'Job Payload (JSON Array)' });
    await input.fill('["not a number"]');
    await page.getByRole('button', { name: 'Dispatch Job' }).click();
    await expect(page.getByRole('alert')).toContainText('Enter a non-empty JSON array of numbers');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(input).toBeFocused();
    await page.getByRole('button', { name: 'Use [10, 20, 30]' }).click();
    await expect(input).toHaveValue('[10, 20, 30]');
    await expect(page.getByRole('alert')).toBeHidden();
  });

  test('unavailable data is distinct from measured zero and recovers', async ({ page }) => {
    await expect(page.locator('#environment-label')).toHaveText('Local cluster');
    const route = '**/api/metrics';
    const unavailable = (r: Route) => r.fulfill({ json: { environment: 'local', metricsAvailable: false } });
    await page.route(route, unavailable);
    await expect(page.locator('#connection-state')).toHaveText('Metrics unavailable');
    await expect(page.locator('#metric-healthy')).toHaveText('—');
    await expect(page.locator('#memory-percent')).toHaveText('—');
    await expect(page.locator('#circuit-breakers')).toContainText('Worker data unavailable');
    await page.unroute(route, unavailable);
    await expect(page.locator('#metric-healthy')).toHaveText(/^\d+$/);
  });

  test('320px navigation jumps to the section without horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    const workers = page.getByRole('link', { name: 'Workers', exact: true });
    await workers.click();
    await expect(page).toHaveURL(/#workers$/);
    await expect(workers).toHaveAttribute('aria-current', 'location');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });
});
