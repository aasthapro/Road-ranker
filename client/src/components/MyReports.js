import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';

const MyReports = ({ citizen, authReady }) => {
  const [reports, setReports] = useState([]);
  const [loadError, setLoadError] = useState('');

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

  if (!authReady) {
    return <p style={{ textAlign: 'center' }}>Checking your login...</p>;
  }

  if (!citizen) {
    return (
      <p style={{ textAlign: 'center' }}>
        Please <Link to="/login">log in</Link> to see your reports.
      </p>
    );
  }

  return (
    <div style={{ maxWidth: '900px', margin: '20px auto', padding: '20px', fontFamily: 'Arial, sans-serif', textAlign: 'left' }}>
      <h2>My Reports</h2>
      <p style={{ color: '#555' }}>Reports you filed, newest first. Status is updated by an administrator.</p>
      {loadError && <p style={{ color: '#990000' }}>{loadError}</p>}
      {!loadError && reports.length === 0 && (
        <p>You have not filed a report yet. <Link to="/">Submit one</Link>.</p>
      )}
      {reports.length > 0 && (
        <table style={{ width: '100%', borderCollapse: 'collapse', backgroundColor: 'white' }}>
          <thead>
            <tr style={{ backgroundColor: '#007bff', color: 'white', textAlign: 'left' }}>
              <th style={{ padding: '10px' }}>Filed</th>
              <th style={{ padding: '10px' }}>Category</th>
              <th style={{ padding: '10px' }}>Severity</th>
              <th style={{ padding: '10px' }}>Status</th>
              <th style={{ padding: '10px' }}>Confirmations</th>
            </tr>
          </thead>
          <tbody>
            {reports.map((report) => (
              <tr key={report.id} style={{ borderBottom: '1px solid #ddd' }}>
                <td style={{ padding: '10px' }}>
                  <div>#{report.id}</div>
                  <div style={{ fontSize: '0.8em', color: '#555' }}>
                    {new Date(report.submission_timestamp).toLocaleString()}
                  </div>
                </td>
                <td style={{ padding: '10px' }}>
                  <strong>{report.category}</strong>
                  {report.description && (
                    <div style={{ fontSize: '0.85em', color: '#555' }}>{report.description}</div>
                  )}
                  {report.photo_url && (
                    <img
                      src={`http://localhost:5000${report.photo_url}`}
                      alt=""
                      style={{ display: 'block', marginTop: 6, maxWidth: 160, borderRadius: 4 }}
                    />
                  )}
                </td>
                <td style={{ padding: '10px' }}>{report.severity}</td>
                <td style={{ padding: '10px', fontWeight: 'bold', color: report.status === 'Resolved' ? 'green' : '#007bff' }}>
                  {report.status || 'Pending'}
                </td>
                <td style={{ padding: '10px' }}>{report.confirmation_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};

export default MyReports;
