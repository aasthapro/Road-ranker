import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import MapComponent from './Mapcomponent';

// Used when the browser cannot provide a phone location. Vidhana Soudha, Bengaluru.
const fallbackCenter = { lat: 12.9716, long: 77.5946 };

const ReportForm = ({ citizen, authReady }) => {
  // --- Form State ---
  const [category, setCategory] = useState('Pothole');
  const [severity, setSeverity] = useState('Medium');
  const [description, setDescription] = useState('');

  // Phone GPS. Dragging the map pin does not change this.
  const [deviceLocation, setDeviceLocation] = useState(null);
  // Where the citizen says the road problem is. Starts at the GPS point.
  const [problemLocation, setProblemLocation] = useState(null);
  const [locationStatus, setLocationStatus] = useState('Waiting for location...');
  const [locationError, setLocationError] = useState(null);
  const [matchPrompt, setMatchPrompt] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [photoError, setPhotoError] = useState('');
  const photoInputRef = useRef(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  // --- Step 1: Get Location on Load ---
  useEffect(() => {
    const showFallbackMap = (message) => {
      setProblemLocation(fallbackCenter);
      setLocationError(message);
      setLocationStatus('Phone location is unavailable. Drag the pin from Bengaluru to the problem.');
    };

    // Check if browser supports geolocation
    if (!navigator.geolocation) {
      showFallbackMap('This browser cannot read a phone location.');
      return;
    }

    // Options for higher accuracy
    const geoOptions = {
      enableHighAccuracy: true, // Request best possible accuracy (uses GPS)
      timeout: 10000,          // Wait 10 seconds before failing
      maximumAge: 0            // Don't use a cached position
    };

    // Success callback
    const onSuccess = (position) => {
      console.log('Got device position:', position);
      const lat = position.coords.latitude;
      const long = position.coords.longitude;
      setDeviceLocation({
        lat,
        long,
        accuracy: position.coords.accuracy // Accuracy in meters
      });
      setProblemLocation({ lat, long });
      setLocationStatus(`Location acquired (Accuracy: ${Math.round(position.coords.accuracy)}m)`);
    };

    // Error callback
    const onError = (error) => {
      console.error('Geolocation error:', error);
      showFallbackMap('Phone location was denied or timed out.');
    };

    // Request current position
    navigator.geolocation.getCurrentPosition(onSuccess, onError, geoOptions);

  }, []); // Empty dependency array means this runs once when component mounts

  useEffect(() => {
    if (!photo) {
      setPhotoPreview('');
      return undefined;
    }
    const previewUrl = URL.createObjectURL(photo);
    setPhotoPreview(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [photo]);

  const explainResult = (data) => {
    if (data.alreadyConfirmed) {
      alert('You already confirmed this nearby report. It was not counted again.');
    } else if (data.isDuplicate) {
      alert('A similar report nearby was already logged. Your confirmation was added.');
    } else if (deviceLocation) {
      alert('Report submitted successfully with real GPS location!');
    } else {
      alert('Report submitted. The pin was placed on the map because phone GPS was unavailable.');
    }
    setCategory('Pothole');
    setSeverity('Medium');
    setDescription('');
    setPhoto(null);
    setPhotoError('');
    if (photoInputRef.current) {
      photoInputRef.current.value = '';
    }
    setMatchPrompt(null);
  };

  const sendReport = async (payload) => {
    if (submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const body = new FormData();
      Object.entries(payload).forEach(([key, value]) => {
        if (value !== undefined && value !== null) {
          body.append(key, String(value));
        }
      });
      if (photo) {
        body.append('photo', photo);
      }
      const response = await axios.post('http://localhost:5000/api/reports', body);
      if (response.data.needsDecision) {
        setMatchPrompt({ payload, candidates: response.data.candidates });
        return;
      }
      explainResult(response.data);
    } catch (error) {
      console.error('Error submitting report:', error);
      if (error.response && error.response.status === 401) {
        alert('Please log in before submitting a report.');
        return;
      }
      const serverMessage = error.response && error.response.data && error.response.data.error;
      alert(serverMessage || 'Failed to submit report. Check console.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  // --- Step 2: Handle Form Submission ---
  const handleSubmit = async (e) => {
    e.preventDefault();

    if (matchPrompt) {
      return;
    }

    if (!citizen) {
      alert('Please log in before submitting a report.');
      return;
    }

    if (!problemLocation) {
      alert('Cannot submit yet. Wait for the phone location, or place the pin on the map.');
      return;
    }

    await sendReport({
      category,
      severity,
      description,
      lat: problemLocation.lat,
      long: problemLocation.long,
      device_lat: deviceLocation ? deviceLocation.lat : null,
      device_long: deviceLocation ? deviceLocation.long : null,
      device_accuracy: deviceLocation ? deviceLocation.accuracy : null
    });
  };

  // --- Step 3: Render the Form ---
  return (
    <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxWidth: '400px', margin: '20px auto', padding: '20px', border: '1px solid #ccc', borderRadius: '8px', backgroundColor: '#f9f9f9' }}>
      <h2>Submit a Road Problem (Smart v1)</h2>

      {/* Geolocation Status Display */}
      <div style={{ padding: '10px', backgroundColor: deviceLocation ? '#e6f7ff' : locationError ? '#fff6dd' : '#e6f7ff', borderRadius: '4px', fontSize: '0.9em', color: deviceLocation ? '#0056b3' : locationError ? '#6b4e00' : '#0056b3', border: locationError && !deviceLocation ? '1px solid #e0c36a' : 'none' }}>
        <strong>Location Status:</strong> {locationStatus}
        {deviceLocation && (
          <div style={{ fontSize: '0.8em', marginTop: '5px' }}>
            Phone GPS: {deviceLocation.lat.toFixed(5)}, {deviceLocation.long.toFixed(5)}
          </div>
        )}
        {problemLocation && (
          <div style={{ fontSize: '0.8em', marginTop: '5px' }}>
            Problem pin: {problemLocation.lat.toFixed(5)}, {problemLocation.long.toFixed(5)}
          </div>
        )}
      </div>

      {/* --- DISPLAY MAP WITH DRAGGABLE PIN --- */}
      {problemLocation && (
        <div>
          <div style={{ height: '220px', width: '100%', borderRadius: '8px', overflow: 'hidden', border: '1px solid #ddd' }}>
            <MapComponent
              key={matchPrompt ? 'deciding' : 'editing'}
              lat={problemLocation.lat}
              long={problemLocation.long}
              zoom={deviceLocation ? 16 : 12}
              draggable={!matchPrompt}
              onLocationSelect={(newLat, newLong) => {
                if (matchPrompt) {
                  return;
                }
                setProblemLocation({ lat: newLat, long: newLong });
              }}
            />
          </div>
          <p style={{ fontSize: '0.75em', color: '#666', textAlign: 'center', margin: '5px 0' }}>
            {deviceLocation
              ? 'Drag the pin if the problem is not exactly where your phone is. The phone GPS stays the same.'
              : 'Drag the pin to the problem. This report will not include a phone GPS reading.'}
          </p>
        </div>
      )}

      <label>
        <strong>Problem Category:</strong>
        <select value={category} onChange={(e) => setCategory(e.target.value)} disabled={Boolean(matchPrompt)} style={{ width: '100%', padding: '8px', marginTop: '5px' }}>
          <option value="Pothole">Pothole</option>
          <option value="Waterlogging">Waterlogging</option>
          <option value="Damaged Road Sign">Damaged Road Sign</option>
          <option value="Street Light Out">Street Light Out</option>
          <option value="Other">Other</option>
        </select>
      </label>

      <label>
        <strong>Severity Level:</strong>
        <div style={{ display: 'flex', gap: '15px', marginTop: '5px' }}>
          <label><input type="radio" name="severity" value="Low" checked={severity === 'Low'} onChange={() => setSeverity('Low')} disabled={Boolean(matchPrompt)} /> Low</label>
          <label><input type="radio" name="severity" value="Medium" checked={severity === 'Medium'} onChange={() => setSeverity('Medium')} disabled={Boolean(matchPrompt)} /> Medium</label>
          <label><input type="radio" name="severity" value="High" checked={severity === 'High'} onChange={() => setSeverity('High')} disabled={Boolean(matchPrompt)} /> High</label>
        </div>
      </label>

      <label>
        <strong>Optional Description:</strong>
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} disabled={Boolean(matchPrompt)} placeholder="E.g., Near the main gate..." style={{ width: '100%', padding: '8px', marginTop: '5px', height: '60px' }} />
      </label>

      <label>
        <strong>Optional photo:</strong>
        <input
          ref={photoInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(event) => {
            const file = event.target.files && event.target.files[0];
            if (!file) {
              setPhoto(null);
              setPhotoError('');
              return;
            }
            const allowed = ['image/jpeg', 'image/png', 'image/webp'];
            if (!allowed.includes(file.type)) {
              setPhoto(null);
              setPhotoError('Use a JPEG, PNG, or WebP photo.');
              event.target.value = '';
              return;
            }
            if (file.size > 2 * 1024 * 1024) {
              setPhoto(null);
              setPhotoError('Use a photo of 2 MB or smaller.');
              event.target.value = '';
              return;
            }
            setPhoto(file);
            setPhotoError('');
          }}
          disabled={Boolean(matchPrompt)}
          style={{ display: 'block', marginTop: '5px' }}
        />
      </label>
      <p style={{ fontSize: '0.75em', color: '#666', margin: 0 }}>One image, up to 2 MB. It is saved when a new report is created.</p>
      {photoError && <p style={{ fontSize: '0.8em', color: '#990000', margin: 0 }}>{photoError}</p>}
      {photoPreview && (
        <img src={photoPreview} alt="Selected report" style={{ maxWidth: '100%', maxHeight: 140, objectFit: 'cover', borderRadius: 4 }} />
      )}

      {!authReady && <p>Checking your login...</p>}
      {authReady && !citizen && (
        <p>Please <Link to="/login">log in</Link> before submitting a report. New here? <Link to="/register">Create an account</Link>.</p>
      )}
      {authReady && citizen && (
        <button type="submit" disabled={!problemLocation || submitting || Boolean(matchPrompt)} style={{ padding: '10px', backgroundColor: problemLocation && !submitting && !matchPrompt ? '#007bff' : '#ccc', color: 'white', border: 'none', borderRadius: '4px', cursor: problemLocation && !submitting && !matchPrompt ? 'pointer' : 'not-allowed', fontSize: '16px', marginTop: '10px' }}>
          {submitting ? 'Submitting...' : matchPrompt ? 'Choose below first' : problemLocation ? 'Submit Report' : 'Waiting for GPS...'}
        </button>
      )}

      {matchPrompt && (
        <div style={{ padding: '10px', border: '1px solid #007bff', borderRadius: '4px', textAlign: 'left' }}>
          <strong>Is this the same problem?</strong>
          <p style={{ fontSize: '0.85em' }}>These open reports are close to your phone or the pin you placed. Nothing is saved until you choose.</p>
          {matchPrompt.candidates.map((candidate) => (
            <div key={candidate.id} style={{ marginBottom: '10px' }}>
              <div style={{ fontSize: '0.85em' }}>
                #{candidate.id} {candidate.category}, {candidate.severity}, {candidate.distance_metres} m away
                {candidate.description ? ` — ${candidate.description}` : ''}
              </div>
              {candidate.severity !== matchPrompt.payload.severity && (
                <div style={{ fontSize: '0.8em', color: '#6b4e00' }}>
                  You chose {matchPrompt.payload.severity}. This report is {candidate.severity}.
                </div>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={() => sendReport({ ...matchPrompt.payload, decision: 'same', report_id: candidate.id })}
                style={{ marginTop: '4px', padding: '6px 10px', cursor: submitting ? 'not-allowed' : 'pointer' }}
              >
                This is the same problem
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={submitting}
            onClick={() => sendReport({ ...matchPrompt.payload, decision: 'new' })}
            style={{ padding: '6px 10px', cursor: submitting ? 'not-allowed' : 'pointer' }}
          >
            This is a different problem
          </button>
        </div>
      )}

      {!problemLocation && !locationError && (
        <p style={{fontSize: '0.8em', color: 'gray'}}>Please allow location access, or wait for the map so you can place the pin yourself.</p>
      )}
    </form>
  );
};

export default ReportForm;