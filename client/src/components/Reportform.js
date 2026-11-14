import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import MapComponent from './Mapcomponent';
import './Reportform.css';

// Used when the browser cannot provide a phone location. Vidhana Soudha, Bengaluru.
const fallbackCenter = { lat: 12.9716, long: 77.5946 };
const nearbyRadiusMetres = 1000;
// A new fix, not a cached one. maximumAge 0 refuses a stored reading.
const freshGpsOptions = {
  enableHighAccuracy: true,
  timeout: 10000,
  maximumAge: 0,
};

function readFreshPhoneLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      const unavailable = new Error('This browser cannot read a phone location.');
      unavailable.isPhoneLocation = true;
      reject(unavailable);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const long = position.coords.longitude;
        const accuracy = position.coords.accuracy;
        if (!Number.isFinite(lat) || !Number.isFinite(long) || !Number.isFinite(accuracy)) {
          const incomplete = new Error('The phone location reading was incomplete. Try again.');
          incomplete.isPhoneLocation = true;
          reject(incomplete);
          return;
        }
        resolve({ lat, long, accuracy });
      },
      (error) => {
        let message = 'Phone location is unavailable. Try again when GPS is available.';
        if (error && error.code === 1) {
          message = 'Phone location permission is required to confirm a report.';
        } else if (error && error.code === 3) {
          message = 'The phone location request timed out. Try again when GPS is available.';
        }
        const locationError = new Error(message);
        locationError.isPhoneLocation = true;
        reject(locationError);
      },
      freshGpsOptions
    );
  });
}

function distanceMetres(lat1, lon1, lat2, lon2) {
  const earthRadius = 6371000;
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const latitudeChange = toRadians(lat2 - lat1);
  const longitudeChange = toRadians(lon2 - lon1);
  const haversine = Math.sin(latitudeChange / 2) ** 2
    + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(longitudeChange / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.sqrt(haversine));
}

function nearbyOpenReports(reports, pin) {
  if (!pin) {
    return [];
  }
  return reports.filter((report) => {
    if (report.status !== 'Pending' && report.status !== 'In Progress') {
      return false;
    }
    const distance = distanceMetres(pin.lat, pin.long, Number(report.lat), Number(report.long));
    return Number.isFinite(distance) && distance <= nearbyRadiusMetres;
  });
}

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
  const [knownReports, setKnownReports] = useState([]);
  const [confirmingId, setConfirmingId] = useState(null);
  const confirmingRef = useRef(false);
  const [mapNotice, setMapNotice] = useState(null);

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
    navigator.geolocation.getCurrentPosition(onSuccess, onError, freshGpsOptions);

  }, []); // Empty dependency array means this runs once when component mounts

  useEffect(() => {
    let cancelled = false;
    axios.get('http://localhost:5000/api/reports')
      .then((response) => {
        if (!cancelled) {
          setKnownReports(Array.isArray(response.data) ? response.data : []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMapNotice({ kind: 'error', text: 'Nearby reports could not be loaded.' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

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

  const confirmNearbyReport = async (report) => {
    if (confirmingRef.current || submittingRef.current) {
      return;
    }
    if (!citizen) {
      setMapNotice({ kind: 'error', text: 'Log in before confirming a report.' });
      return;
    }

    confirmingRef.current = true;
    setConfirmingId(report.id);
    setMapNotice({ kind: 'notice', text: 'Checking your current location...' });
    try {
      const phone = await readFreshPhoneLocation();
      const response = await axios.post(`http://localhost:5000/api/reports/${report.id}/confirm`, {
        device_lat: phone.lat,
        device_long: phone.long,
        device_accuracy: phone.accuracy,
      });
      const data = response.data;
      if (data.report) {
        setKnownReports((current) => current.map((item) => (
          item.id === report.id
            ? {
              ...item,
              confirmation_count: data.report.confirmation_count,
              priority_score: data.report.priority_score,
            }
            : item
        )));
      }
      setMapNotice({
        kind: data.alreadyConfirmed ? 'notice' : 'success',
        text: data.message || 'Report confirmed successfully!',
      });
    } catch (error) {
      if (error.isPhoneLocation) {
        setMapNotice({ kind: 'error', text: error.message });
      } else {
        const serverMessage = error.response && error.response.data && error.response.data.error;
        if (error.response && error.response.status === 401) {
          setMapNotice({ kind: 'error', text: 'Log in before confirming a report.' });
        } else {
          setMapNotice({ kind: 'error', text: serverMessage || 'The report could not be confirmed.' });
        }
      }
    } finally {
      confirmingRef.current = false;
      setConfirmingId(null);
    }
  };

  const leaveReportUnchanged = () => {
    setMapNotice({
      kind: 'notice',
      text: 'That report was left unchanged. Continue the form to report a different problem.',
    });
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
  const nearbyReports = nearbyOpenReports(knownReports, problemLocation);

  return (
    <form className="report-layout" onSubmit={handleSubmit}>
      <section className="report-card report-card--map">
        <h2 className="report-card__title">Where is the problem?</h2>
        <p className="report-card__lead">The blue pin marks the new problem. Coloured dots are open reports within 1 km. Click a dot to review it before you submit.</p>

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
                nearbyReports={nearbyReports}
                confirmingId={confirmingId}
                onConfirmReport={confirmNearbyReport}
                onReportSeparately={leaveReportUnchanged}
                onLocationSelect={(newLat, newLong) => {
                  if (matchPrompt) {
                    return;
                  }
                  setProblemLocation({ lat: newLat, long: newLong });
                }}
              />
            </div>
            <ul className="map-legend">
              <li><span className="map-legend__pin" /> Your new report</li>
              <li><span className="map-legend__dot map-legend__dot--high" /> High</li>
              <li><span className="map-legend__dot map-legend__dot--medium" /> Medium</li>
              <li><span className="map-legend__dot map-legend__dot--low" /> Low</li>
            </ul>
            {mapNotice && (
              <p className={mapNotice.kind === 'error' ? 'banner banner--error' : mapNotice.kind === 'success' ? 'banner banner--success' : 'banner banner--notice'}>
                {mapNotice.text}
              </p>
            )}
            <p className="report-hint">
              {nearbyReports.length === 0
                ? 'No open reports within 1 km of this pin.'
                : `${nearbyReports.length} open ${nearbyReports.length === 1 ? 'report' : 'reports'} within 1 km. Opening a marker does not confirm it.`}
            </p>
            <p className="report-hint">
              {deviceLocation
                ? 'Drag the blue pin, or click the map, if the problem is not exactly where your phone is. The phone GPS stays the same.'
                : 'Drag the blue pin or click the map to mark the problem. This report will not include a phone GPS reading.'}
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