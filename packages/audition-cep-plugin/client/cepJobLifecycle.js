/**
 * AVAPARDAZ CEP — Job lifecycle state machine (AUDIT-002)
 *
 * Pure helpers so poll transport failures never re-enable Start while a job id
 * is still live (orphan / duplicate-start hazard).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AvpCepJobLifecycle = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var JOB_STATES = {
    IDLE: 'IDLE',
    CONNECTED: 'CONNECTED',
    POLLING: 'POLLING',
    CONNECTION_LOST: 'CONNECTION_LOST',
    RECONNECTING: 'RECONNECTING',
    CANCEL_PENDING: 'CANCEL_PENDING',
    COMPLETED: 'COMPLETED',
    FAILED: 'FAILED',
  };

  var MAX_RECONNECT_ATTEMPTS = 5;
  var BASE_BACKOFF_MS = 450;
  var MAX_BACKOFF_MS = 8000;

  function createInitialJobLifecycle() {
    return {
      state: JOB_STATES.IDLE,
      activeJobId: null,
      reconnectAttempts: 0,
      startDisabled: false,
      cancelDisabled: true,
      retryVisible: false,
      clearJobId: true,
    };
  }

  function computeBackoffMs(attempt) {
    var n = Math.max(0, Number(attempt) || 0);
    var ms = BASE_BACKOFF_MS * Math.pow(2, n);
    return Math.min(MAX_BACKOFF_MS, ms);
  }

  /**
   * @param {object} current
   * @param {{ type: string, jobId?: string|null, errorMessage?: string|null }} event
   */
  function reduceJobLifecycle(current, event) {
    var prev = current || createInitialJobLifecycle();
    var type = event && event.type;

    switch (type) {
      case 'JOB_STARTED':
        return {
          state: JOB_STATES.POLLING,
          activeJobId: event.jobId || prev.activeJobId,
          reconnectAttempts: 0,
          startDisabled: true,
          cancelDisabled: false,
          retryVisible: false,
          clearJobId: false,
        };

      case 'POLL_OK_RUNNING':
        return {
          state: JOB_STATES.POLLING,
          activeJobId: prev.activeJobId,
          reconnectAttempts: 0,
          startDisabled: true,
          cancelDisabled: false,
          retryVisible: false,
          clearJobId: false,
        };

      case 'POLL_TRANSPORT_ERROR':
        return {
          state: JOB_STATES.CONNECTION_LOST,
          activeJobId: prev.activeJobId,
          reconnectAttempts: prev.reconnectAttempts,
          startDisabled: true,
          cancelDisabled: false,
          retryVisible: true,
          clearJobId: false,
        };

      case 'RECONNECT_STARTED':
        return {
          state: JOB_STATES.RECONNECTING,
          activeJobId: prev.activeJobId,
          reconnectAttempts: prev.reconnectAttempts + 1,
          startDisabled: true,
          cancelDisabled: false,
          retryVisible: false,
          clearJobId: false,
        };

      case 'RECONNECT_OK':
        return {
          state: JOB_STATES.POLLING,
          activeJobId: event.jobId || prev.activeJobId,
          reconnectAttempts: 0,
          startDisabled: true,
          cancelDisabled: false,
          retryVisible: false,
          clearJobId: false,
        };

      case 'RECONNECT_FAILED': {
        var attempts = prev.reconnectAttempts;
        var exhausted = attempts >= MAX_RECONNECT_ATTEMPTS;
        return {
          state: exhausted ? JOB_STATES.FAILED : JOB_STATES.CONNECTION_LOST,
          activeJobId: exhausted ? null : prev.activeJobId,
          reconnectAttempts: attempts,
          startDisabled: !exhausted,
          cancelDisabled: exhausted,
          retryVisible: !exhausted,
          clearJobId: exhausted,
        };
      }

      case 'CANCEL_REQUESTED':
        return {
          state: JOB_STATES.CANCEL_PENDING,
          activeJobId: prev.activeJobId,
          reconnectAttempts: prev.reconnectAttempts,
          startDisabled: true,
          cancelDisabled: true,
          retryVisible: false,
          clearJobId: false,
        };

      case 'JOB_COMPLETED':
        return {
          state: JOB_STATES.COMPLETED,
          activeJobId: null,
          reconnectAttempts: 0,
          startDisabled: false,
          cancelDisabled: true,
          retryVisible: false,
          clearJobId: true,
        };

      case 'JOB_FAILED':
      case 'JOB_CANCELLED':
        return {
          state: JOB_STATES.FAILED,
          activeJobId: null,
          reconnectAttempts: 0,
          startDisabled: false,
          cancelDisabled: true,
          retryVisible: false,
          clearJobId: true,
        };

      case 'RESET_IDLE':
        return createInitialJobLifecycle();

      default:
        return prev;
    }
  }

  return {
    JOB_STATES: JOB_STATES,
    MAX_RECONNECT_ATTEMPTS: MAX_RECONNECT_ATTEMPTS,
    BASE_BACKOFF_MS: BASE_BACKOFF_MS,
    MAX_BACKOFF_MS: MAX_BACKOFF_MS,
    createInitialJobLifecycle: createInitialJobLifecycle,
    computeBackoffMs: computeBackoffMs,
    reduceJobLifecycle: reduceJobLifecycle,
  };
});
