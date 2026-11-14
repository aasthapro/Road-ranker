import React, { useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';

import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';

const submissionIcon = L.icon({
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
});

const severityColors = {
  High: '#b91c1c',
  Medium: '#b45309',
  Low: '#15803d',
};

function severityIcon(severity) {
  const color = severityColors[severity] || severityColors.Low;
  return L.divIcon({
    className: 'nearby-marker',
    html: `<span style="background:${color}"></span>`,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    popupAnchor: [0, -12],
  });
}

function formatReportedDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'Date unavailable';
  }
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

const MapUpdater = ({ center }) => {
  const map = useMap();
  useEffect(() => {
    map.setView(center, map.getZoom());
  }, [center, map]);
  return null;
};

const MapClick = ({ enabled, onLocationSelect }) => {
  useMapEvents({
    click(event) {
      if (enabled && onLocationSelect) {
        onLocationSelect(event.latlng.lat, event.latlng.lng);
      }
    },
  });
  return null;
};

const NearbyReportMarker = ({ report, confirming, onConfirm, onReportSeparately }) => {
  const map = useMap();
  const confirmationCount = Number(report.confirmation_count);
  const shownCount = Number.isFinite(confirmationCount) ? confirmationCount : 0;

  return (
    <Marker position={[Number(report.lat), Number(report.long)]} icon={severityIcon(report.severity)}>
      <Popup>
        <div className="nearby-popup">
          <p><strong>Report #{report.id}</strong></p>
          <p>Category: {report.category}</p>
          <p>Severity: {report.severity}</p>
          <p>Status: {report.status}</p>
          <p>Reported: {formatReportedDate(report.submission_timestamp)}</p>
          <p>Confirmations: {shownCount}</p>
          <button
            type="button"
            disabled={confirming}
            onClick={() => onConfirm(report)}
          >
            {confirming ? 'Checking your current location...' : 'This is the same problem – Confirm'}
          </button>
          <button
            type="button"
            disabled={confirming}
            onClick={() => {
              onReportSeparately(report);
              window.setTimeout(() => map.closePopup(), 0);
            }}
          >
            This is a different problem – Report separately
          </button>
        </div>
      </Popup>
    </Marker>
  );
};

const MapComponent = ({
  lat,
  long,
  zoom = 16,
  onLocationSelect,
  draggable = true,
  nearbyReports = [],
  confirmingId = null,
  onConfirmReport,
  onReportSeparately,
}) => {
  const position = [lat, long];

  const eventHandlers = {
    dragend(event) {
      const coord = event.target.getLatLng();
      if (onLocationSelect) {
        onLocationSelect(coord.lat, coord.lng);
      }
    },
  };

  return (
    <MapContainer
      center={position}
      zoom={zoom}
      className="problem-map"
      style={{ height: '100%', width: '100%' }}
    >
      <MapUpdater center={position} />
      <MapClick enabled={draggable} onLocationSelect={onLocationSelect} />
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <Marker
        position={position}
        draggable={draggable}
        icon={submissionIcon}
        eventHandlers={eventHandlers}
        zIndexOffset={1000}
      >
        <Popup>Drag this pin to the exact spot of the issue, or click the map.</Popup>
      </Marker>
      {nearbyReports.map((report) => (
        <NearbyReportMarker
          key={report.id}
          report={report}
          confirming={confirmingId === report.id}
          onConfirm={onConfirmReport}
          onReportSeparately={onReportSeparately}
        />
      ))}
    </MapContainer>
  );
};

export default MapComponent;
