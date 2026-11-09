import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import AdminMap from './AdminMap';

// A new Medium report scores 0.285. A new High report scores 0.445.
const newMediumScore = 0.285;
const newHighScore = 0.445;

function priorityColor(score) {
  const value = Number(score) || 0;
  if (value > newHighScore) return '#dc3545';
  if (value > newMediumScore) return '#d39e00';
  return '#28a745';
}

const AdminDashboard = ({ citizen, authReady }) => {
  const [reports, setReports] = useState([]);
  const [filter, setFilter] = useState('All'); // Filter state: All, Pending, In Progress, Resolved
  const isAdmin = Boolean(citizen && citizen.role === 'admin');

  const fetchReports = async () => {
    try {
      const response = await axios.get('http://localhost:5000/api/reports');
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

  if (!authReady) {
    return <p style={{ textAlign: 'center' }}>Checking your login...</p>;
  }

  if (!isAdmin) {
    return (
      <p style={{ textAlign: 'center' }}>
        This page is for administrators. <Link to="/">Back to the citizen portal</Link>
      </p>
    );
  }

  // Filter reports based on selected tab
  const filteredReports = reports.filter((report) => {
    if (filter === 'All') return true;
    return report.status === filter;
  });

  return (
    <div style={{ maxWidth: '1000px', margin: '20px auto', padding: '20px', fontFamily: 'Arial, sans-serif' }}>
      <h2>Admin Priority Queue & Dashboard</h2>

      {/* Filter Buttons */}
      <div style={{ display: 'flex', gap: '10px', marginBottom: '20px' }}>
        {['All', 'Pending', 'In Progress', 'Resolved'].map((tab) => (
          <button
            key={tab}
            onClick={() => setFilter(tab)}
            style={{
              padding: '8px 16px',
              backgroundColor: filter === tab ? '#007bff' : '#f0f0f0',
              color: filter === tab ? 'white' : 'black',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
              fontWeight: 'bold'
            }}
          >
            {tab}
          </button>
        ))}
      </div>

      <AdminMap reports={filteredReports} />
      <p style={{ fontSize: '0.85em', color: '#555', marginTop: 0 }}>
        Pins follow the status filter. Open a pin for the description, coordinates, and status.
        Red scores are above a new High report (0.445). Amber scores are above a new Medium report (0.285).
      </p>

      {/* Reports Table */}
      <table style={{ width: '100%', borderCollapse: 'collapse', backgroundColor: 'white', boxShadow: '0 2px 4px rgba(0,0,0,0.1)' }}>
        <thead>
          <tr style={{ backgroundColor: '#007bff', color: 'white', textAlign: 'left' }}>
            <th style={{ padding: '10px' }}>ID</th>
            <th style={{ padding: '10px' }}>Category</th>
            <th style={{ padding: '10px' }}>Severity</th>
            <th style={{ padding: '10px' }}>Confirmations</th>
            <th style={{ padding: '10px' }}>Priority Score</th>
            <th style={{ padding: '10px' }}>Current Status</th>
            <th style={{ padding: '10px' }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {filteredReports.length > 0 ? (
            filteredReports.map((report) => (
              <tr key={report.id} style={{ borderBottom: '1px solid #ddd' }}>
                <td style={{ padding: '10px' }}>#{report.id}</td>
                <td style={{ padding: '10px', fontWeight: 'bold' }}>{report.category}</td>
                <td style={{ padding: '10px' }}>
                  <span style={{
                    padding: '4px 8px',
                    borderRadius: '4px',
                    color: 'white',
                    backgroundColor: report.severity === 'High' ? '#dc3545' : report.severity === 'Medium' ? '#ffc107' : '#28a745'
                  }}>
                    {report.severity}
                  </span>
                </td>
                <td style={{ padding: '10px', textAlign: 'center', fontWeight: 'bold' }}>{report.confirmation_count}</td>
                <td style={{ padding: '10px', fontWeight: 'bold' }}>
                  <span style={{ color: priorityColor(report.priority_score) }}>
                    {report.priority_score !== undefined && report.priority_score !== null 
                      ? Number(report.priority_score).toFixed(3) 
                      : '0.000'}
                  </span>
                </td>
                <td style={{ padding: '10px' }}>
                  <span style={{ fontWeight: 'bold', color: report.status === 'Resolved' ? 'green' : '#007bff' }}>
                    {report.status || 'Pending'}
                  </span>
                </td>
                <td style={{ padding: '10px' }}>
                  <select
                    value={report.status || 'Pending'}
                    onChange={(e) => handleStatusChange(report.id, e.target.value)}
                    style={{ padding: '5px', borderRadius: '4px' }}
                  >
                    <option value="Pending">Pending</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Resolved">Resolved</option>
                  </select>
                </td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan="7" style={{ padding: '20px', textAlign: 'center', color: 'gray' }}>
                No reports found for "{filter}".
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
};

export default AdminDashboard;