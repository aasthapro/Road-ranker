import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import AdminMap from './AdminMap';
import './AdminDashboard.css';

// A new Medium report at a neutral location scores 0.294.
// A new High report at a neutral location scores 0.438.
const newMediumScore = 0.294;
const newHighScore = 0.438;

function priorityBand(score) {
  const value = Number(score) || 0;
  if (value > newHighScore) return 'high';
  if (value > newMediumScore) return 'medium';
  return 'low';
}

function priorityLabel(band) {
  if (band === 'high') return 'Above new High';
  if (band === 'medium') return 'Above new Medium';
  return 'New Medium or below';
}

function formatScore(score) {
  return score !== undefined && score !== null ? Number(score).toFixed(3) : '0.000';
}

function historyLabel(entry) {
  if (!entry.old_status) {
    return 'Report submitted – Pending';
  }
  const name = entry.changed_by_name || 'Name unavailable';
  return entry.old_status + ' → ' + entry.new_status + ' · ' + name;
}

function filedByLabel(name) {
  if (typeof name === 'string' && name.trim()) {
    return name.trim();
  }
  return 'Filed before accounts';
}

function severityClass(severity) {
  if (severity === 'High') return 'badge badge--high';
  if (severity === 'Low') return 'badge badge--low';
  return 'badge badge--medium';
}

function statusClass(status) {
  if (status === 'Resolved') return 'badge badge--resolved';
  if (status === 'In Progress') return 'badge badge--progress';
  return 'badge badge--pending';
}

function StatusSelect({ report, onChange }) {
  return (
    <select
      className="admin-status-select"
      value={report.status || 'Pending'}
      onChange={(event) => onChange(report.id, event.target.value)}
    >
      <option value="Pending">Pending</option>
      <option value="In Progress">In Progress</option>
      <option value="Resolved">Resolved</option>
    </select>
  );
}

const AdminDashboard = ({ citizen, authReady }) => {
  const [reports, setReports] = useState([]);
  const [filter, setFilter] = useState('All');
  const [historyReportId, setHistoryReportId] = useState(null);
  const [history, setHistory] = useState([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const isAdmin = Boolean(citizen && citizen.role === 'admin');

  const fetchReports = async () => {
    try {
      const response = await axios.get('http://localhost:5000/api/reports/queue');
      // Sort by priority score descending (highest calculated priority first)
      setReports(response.data.sort((a, b) => (b.priority_score || 0) - (a.priority_score || 0)));
    } catch (err) {
      console.error('Error fetching reports:', err);
    }
  };

  useEffect(() => {
    if (!isAdmin) {
      return undefined;
    }
    let cancelled = false;
    axios.get('http://localhost:5000/api/auth/me')
      .then(() => {
        if (!cancelled) {
          fetchReports();
        }
      })
      .catch((err) => {
        if (!(err.response && err.response.status === 401)) {
          console.error('Error checking the admin session:', err);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  // Function to handle status change
  const handleStatusChange = async (id, newStatus) => {
    try {
      await axios.put(`http://localhost:5000/api/reports/${id}/status`, { status: newStatus });
      alert(`Report #${id} status updated to ${newStatus}!`);
      fetchReports(); // Refresh the list
    } catch (err) {
      console.error('Error updating status:', err);
      if (err.response && err.response.status === 401) {
        return;
      }
      if (err.response && err.response.status === 403 && err.response.data && err.response.data.error === 'Admin access is required.') {
        return;
      }
      const serverMessage = err.response && err.response.data && err.response.data.error;
      alert(serverMessage || 'Failed to update status.');
    }
  };

  async function toggleHistory(reportId) {
    if (historyReportId === reportId) {
      setHistoryReportId(null);
      setHistory([]);
      setHistoryLoaded(false);
      setHistoryError('');
      return;
    }
    setHistoryReportId(reportId);
    setHistory([]);
    setHistoryLoaded(false);
    setHistoryError('');
    try {
      const response = await axios.get('http://localhost:5000/api/reports/' + reportId + '/status-history');
      setHistory(response.data);
      setHistoryLoaded(true);
    } catch (err) {
      if (err.response && err.response.status === 401) {
        return;
      }
      setHistoryError('Could not load status history.');
    }
  }

  if (!authReady) {
    return <p className="admin-note">Checking your login...</p>;
  }

  if (!isAdmin) {
    return (
      <p className="admin-note">
        This page is for administrators. <Link to="/">Back to the citizen portal</Link>
      </p>
    );
  }

  // Filter reports based on selected tab
  const filteredReports = reports.filter((report) => {
    if (filter === 'All') return true;
    return report.status === filter;
  });

  const filters = ['All', 'Pending', 'In Progress', 'Resolved'];
  const countFor = (tab) => (
    tab === 'All' ? reports.length : reports.filter((report) => report.status === tab).length
  );

  return (
    <section className="admin-dash">
      <header>
        <h2 className="admin-dash__title">Priority queue</h2>
        <p className="admin-dash__lead">
          Pins follow the status filter. Open a pin for the description, coordinates, and status.
          Red means the score is above a new High report at a neutral location (0.438).
          Amber means it is above a new Medium report at a neutral location (0.294).
          A highway can place a new High report in red. The severity badge stays High, Medium, or Low.
        </p>
      </header>

      <div className="admin-stats">
        {filters.map((tab) => (
          <button
            key={tab}
            type="button"
            className={`admin-stat admin-stat--${tab === 'In Progress' ? 'progress' : tab.toLowerCase()}${filter === tab ? ' is-active' : ''}`}
            onClick={() => setFilter(tab)}
          >
            <span className="admin-stat__count">{countFor(tab)}</span>
            <span className="admin-stat__label">{tab}</span>
          </button>
        ))}
      </div>

      <AdminMap reports={filteredReports} />

      {historyReportId && (
        <section className="status-history" aria-label={`Status history for report ${historyReportId}`}>
          <h3 className="status-history__title">Status history for report #{historyReportId}</h3>
          {historyError && <p className="banner banner--error">{historyError}</p>}
          {!historyError && !historyLoaded && <p className="status-history__empty">Loading status history...</p>}
          {historyLoaded && history.length === 0 && <p className="status-history__empty">No status history yet.</p>}
          {history.length > 0 && (
            <ol className="status-history__list">
              {history.map((entry, index) => (
                <li className="status-history__item" key={historyReportId + '-' + index}>
                  <span>{historyLabel(entry)}</span>
                  <time dateTime={entry.changed_at}>{new Date(entry.changed_at).toLocaleString()}</time>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {filteredReports.length === 0 ? (
        <p className="admin-empty">No reports found for "{filter}".</p>
      ) : (
        <>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">ID</th>
                  <th scope="col">Category</th>
                  <th scope="col">Filed by</th>
                  <th scope="col">Severity</th>
                  <th scope="col">Confirmations</th>
                  <th scope="col">Priority Score</th>
                  <th scope="col">Current Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredReports.map((report) => {
                  const band = priorityBand(report.priority_score);
                  return (
                    <tr key={report.id}>
                      <td>#{report.id}</td>
                      <td className="admin-table__category">{report.category}</td>
                      <td className={report.filed_by ? '' : 'admin-filed-by admin-filed-by--unknown'}>{filedByLabel(report.filed_by)}</td>
                      <td><span className={severityClass(report.severity)}>{report.severity}</span></td>
                      <td>{report.confirmation_count}</td>
                      <td>
                        <span className={`admin-priority admin-priority--${band}`}>
                          {formatScore(report.priority_score)}
                          <span className="admin-priority__label">{priorityLabel(band)}</span>
                        </span>
                      </td>
                      <td><span className={statusClass(report.status)}>{report.status || 'Pending'}</span></td>
                      <td>
                        <StatusSelect report={report} onChange={handleStatusChange} />
                        <button
                          type="button"
                          className="history-button"
                          onClick={() => toggleHistory(report.id)}
                        >
                          {historyReportId === report.id ? 'Hide Status History' : 'View Status History'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="admin-cards">
            {filteredReports.map((report) => {
              const band = priorityBand(report.priority_score);
              return (
                <li className="admin-card" key={report.id}>
                  <div className="admin-card__title">
                    <span className="admin-card__id">#{report.id}</span> {report.category}
                  </div>
                  <div className="admin-card__row">
                    <span className={severityClass(report.severity)}>{report.severity}</span>
                    <span className={`admin-priority admin-priority--${band}`}>
                      {formatScore(report.priority_score)}
                      <span className="admin-priority__label">{priorityLabel(band)}</span>
                    </span>
                  </div>
                  <div className={report.filed_by ? 'admin-card__count' : 'admin-card__count admin-filed-by--unknown'}>
                    Filed by {filedByLabel(report.filed_by)}
                  </div>
                  <div className="admin-card__count">Confirmations: {report.confirmation_count}</div>
                  <span className={statusClass(report.status)}>{report.status || 'Pending'}</span>
                  <StatusSelect report={report} onChange={handleStatusChange} />
                  <button
                    type="button"
                    className="history-button"
                    onClick={() => toggleHistory(report.id)}
                  >
                    {historyReportId === report.id ? 'Hide Status History' : 'View Status History'}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
};

export default AdminDashboard;