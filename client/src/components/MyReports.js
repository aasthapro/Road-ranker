import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import './MyReports.css';

function severityBadge(severity) {
  if (severity === 'High') return 'badge badge--high';
  if (severity === 'Low') return 'badge badge--low';
  return 'badge badge--medium';
}

function reportCardClass(status) {
  if (status === 'Resolved') return 'my-report my-report--resolved';
  if (status === 'In Progress') return 'my-report my-report--progress';
  return 'my-report my-report--pending';
}

function statusBadge(status) {
  if (status === 'Resolved') return 'badge badge--resolved';
  if (status === 'In Progress') return 'badge badge--progress';
  return 'badge badge--pending';
}

function confirmationLabel(count) {
  const value = Number(count);
  if (!Number.isFinite(value)) {
    return count;
  }
  return `${value} ${value === 1 ? 'confirmation' : 'confirmations'}`;
}

function historyLabel(entry) {
  if (!entry.old_status) {
    return 'Report submitted – Pending';
  }
  return entry.old_status + ' → ' + entry.new_status;
}

const MyReports = ({ citizen, authReady }) => {
  const [reports, setReports] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [openHistoryId, setOpenHistoryId] = useState(null);
  const [history, setHistory] = useState([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyError, setHistoryError] = useState('');

  useEffect(() => {
    if (!citizen) {
      setReports([]);
      return;
    }

    axios.get('http://localhost:5000/api/reports/mine')
      .then((response) => {
        setReports(response.data);
        setLoadError('');
      })
      .catch((error) => {
        if (error.response && error.response.status === 401) {
          return;
        }
        setLoadError('Could not load your reports.');
      });
  }, [citizen]);

  async function toggleHistory(reportId) {
    if (openHistoryId === reportId) {
      setOpenHistoryId(null);
      setHistory([]);
      setHistoryError('');
      return;
    }
    setOpenHistoryId(reportId);
    setHistory([]);
    setHistoryLoaded(false);
    setHistoryError('');
    try {
      const response = await axios.get('http://localhost:5000/api/reports/' + reportId + '/status-history');
      setHistory(response.data);
      setHistoryLoaded(true);
    } catch (error) {
      if (error.response && error.response.status === 401) {
        return;
      }
      setHistoryError('Could not load status history.');
    }
  }

  if (!authReady) {
    return <p className="my-reports__status">Checking your login...</p>;
  }

  if (!citizen) {
    return (
      <p className="my-reports__status">
        Please <Link to="/login">log in</Link> to see your reports.
      </p>
    );
  }

  return (
    <section className="my-reports">
      <header>
        <h2 className="my-reports__title">My Reports</h2>
        <p className="my-reports__lead">Reports you filed, newest first. Status is updated by an administrator.</p>
      </header>
      {loadError && <p className="banner banner--error">{loadError}</p>}
      {!loadError && reports.length === 0 && (
        <div className="my-reports__empty">
          <h3 className="my-reports__empty-title">No reports yet</h3>
          <p>You have not filed a report yet.</p>
          <Link className="my-reports__submit" to="/">Submit one</Link>
        </div>
      )}
      {reports.length > 0 && (
        <ul className="my-reports__list">
          {reports.map((report) => (
            <li className={reportCardClass(report.status)} key={report.id}>
              {report.photo_url ? (
                <img
                  className="my-report__photo"
                  src={`http://localhost:5000${report.photo_url}`}
                  alt=""
                />
              ) : (
                <div className="my-report__placeholder">No photo</div>
              )}
              <div className="my-report__body">
                <div className="my-report__heading">
                  <span className="my-report__category">{report.category}</span>
                  <span className="my-report__id">#{report.id}</span>
                  <time className="my-report__time" dateTime={report.submission_timestamp}>
                    {new Date(report.submission_timestamp).toLocaleString()}
                  </time>
                </div>
                {report.description && (
                  <p className="my-report__description">{report.description}</p>
                )}
                {openHistoryId === report.id && (
                  <div className="status-history">
                    {historyError && <p className="banner banner--error">{historyError}</p>}
                    {!historyError && !historyLoaded && <p className="status-history__empty">Loading status history...</p>}
                    {historyLoaded && history.length === 0 && <p className="status-history__empty">No status history yet.</p>}
                    {history.length > 0 && (
                      <ol className="status-history__list">
                        {history.map((entry, index) => (
                          <li className="status-history__item" key={report.id + '-' + index}>
                            <span>{historyLabel(entry)}</span>
                            <time dateTime={entry.changed_at}>{new Date(entry.changed_at).toLocaleString()}</time>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                )}
              </div>
              <div className="my-report__meta">
                <span className={severityBadge(report.severity)}>{report.severity}</span>
                <span className={statusBadge(report.status)}>{report.status || 'Pending'}</span>
                <span className="my-report__count">{confirmationLabel(report.confirmation_count)}</span>
                <button
                  type="button"
                  className="history-button"
                  onClick={() => toggleHistory(report.id)}
                >
                  {openHistoryId === report.id ? 'Hide Status History' : 'View Status History'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

export default MyReports;
