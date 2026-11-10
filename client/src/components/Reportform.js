import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import MapComponent from './Mapcomponent';
import './Reportform.css';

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
  const locationClass = deviceLocation
    ? 'location-status location-status--ready'
    : locationError
      ? 'location-status location-status--fallback'
      : 'location-status';

  return (
    <form className="report-layout" onSubmit={handleSubmit}>
      <section className="report-card report-card--map">
        <h2 className="report-card__title">Where is the problem?</h2>
        <p className="report-card__lead">The pin marks the road problem. Your phone location stays separate when it is available.</p>

        <div className={locationClass}>
          <span className="location-status__label">Location status</span>
          <p className="location-status__message">{locationStatus}</p>
          {(deviceLocation || problemLocation) && (
            <dl className="location-points">
              {deviceLocation && (
                <div>
                  <dt>Phone GPS</dt>
                  <dd>{deviceLocation.lat.toFixed(5)}, {deviceLocation.long.toFixed(5)}</dd>
                </div>
              )}
              {problemLocation && (
                <div>
                  <dt>Problem pin</dt>
                  <dd>{problemLocation.lat.toFixed(5)}, {problemLocation.long.toFixed(5)}</dd>
                </div>
              )}
            </dl>
          )}
        </div>

        {problemLocation && (
          <div>
            <div className="report-map">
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
            <p className="report-hint">
              {deviceLocation
                ? 'Drag the pin if the problem is not exactly where your phone is. The phone GPS stays the same.'
                : 'Drag the pin to the problem. This report will not include a phone GPS reading.'}
            </p>
          </div>
        )}

        {!problemLocation && !locationError && (
          <p className="report-hint">Please allow location access, or wait for the map so you can place the pin yourself.</p>
        )}
      </section>

      <section className="report-card report-card--form">
        <h2 className="report-card__title">Submit a road problem</h2>
        <div className="report-fields">
          <label className="field">
            <span className="field__label">Problem category</span>
            <select className="field__control" value={category} onChange={(e) => setCategory(e.target.value)} disabled={Boolean(matchPrompt)}>
              <option value="Pothole">Pothole</option>
              <option value="Waterlogging">Waterlogging</option>
              <option value="Damaged Road Sign">Damaged Road Sign</option>
              <option value="Street Light Out">Street Light Out</option>
              <option value="Other">Other</option>
            </select>
          </label>

          <fieldset className="field" disabled={Boolean(matchPrompt)}>
            <legend className="field__label">Severity level</legend>
            <div className="severity-choices">
              <label className="severity-card severity-card--low">
                <input type="radio" name="severity" value="Low" checked={severity === 'Low'} onChange={() => setSeverity('Low')} />
                <span className="severity-card__name">Low</span>
                <span className="severity-card__detail">Minor wear</span>
              </label>
              <label className="severity-card severity-card--medium">
                <input type="radio" name="severity" value="Medium" checked={severity === 'Medium'} onChange={() => setSeverity('Medium')} />
                <span className="severity-card__name">Medium</span>
                <span className="severity-card__detail">Needs repair</span>
              </label>
              <label className="severity-card severity-card--high">
                <input type="radio" name="severity" value="High" checked={severity === 'High'} onChange={() => setSeverity('High')} />
                <span className="severity-card__name">High</span>
                <span className="severity-card__detail">Hazardous</span>
              </label>
            </div>
          </fieldset>

          <label className="field">
            <span className="field__label">Optional description</span>
            <textarea className="field__control field__control--area" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} disabled={Boolean(matchPrompt)} placeholder="E.g., Near the main gate..." />
          </label>

          <label className="field">
            <span className="field__label">Optional photo</span>
            <span className="photo-field">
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
              />
            </span>
          </label>
          <p className="field__note">One image, up to 2 MB. It is saved when a new report is created.</p>
          {photoError && <p className="banner banner--error">{photoError}</p>}
          {photoPreview && (
            <img className="photo-preview" src={photoPreview} alt="Selected report" />
          )}

          {!authReady && <p className="report-auth">Checking your login...</p>}
          {authReady && !citizen && (
            <p className="report-auth">Please <Link to="/login">log in</Link> before submitting a report. New here? <Link to="/register">Create an account</Link>.</p>
          )}
          {authReady && citizen && (
            <button className="report-submit" type="submit" disabled={!problemLocation || submitting || Boolean(matchPrompt)}>
              {submitting ? 'Submitting...' : matchPrompt ? 'Choose below first' : problemLocation ? 'Submit Report' : 'Waiting for GPS...'}
            </button>
          )}

          {matchPrompt && (
            <div className="match-card">
              <h3 className="match-card__title">Is this the same problem?</h3>
              <p className="match-card__lead">These open reports are close to your phone or the pin you placed. Nothing is saved until you choose.</p>
              {matchPrompt.candidates.map((candidate) => (
                <div className="match-candidate" key={candidate.id}>
                  <p>
                    #{candidate.id} {candidate.category}, {candidate.severity}, {candidate.distance_metres} m away
                    {candidate.description ? ` — ${candidate.description}` : ''}
                  </p>
                  {candidate.severity !== matchPrompt.payload.severity && (
                    <p className="match-warning">
                      You chose {matchPrompt.payload.severity}. This report is {candidate.severity}.
                    </p>
                  )}
                  <button
                    type="button"
                    className="match-choice"
                    disabled={submitting}
                    onClick={() => sendReport({ ...matchPrompt.payload, decision: 'same', report_id: candidate.id })}
                  >
                    This is the same problem
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="match-choice--new"
                disabled={submitting}
                onClick={() => sendReport({ ...matchPrompt.payload, decision: 'new' })}
              >
                This is a different problem
              </button>
            </div>
          )}
        </div>
      </section>
    </form>
  );
};

export default ReportForm;