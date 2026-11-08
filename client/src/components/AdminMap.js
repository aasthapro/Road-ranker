import React, { useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';

const fallbackCenter = [12.9716, 77.5946];

L.Marker.prototype.options.icon = L.icon({
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
  iconAnchor: [12, 41],
});

function placedReports(reports) {
  return reports.filter((report) => Number.isFinite(Number(report.lat)) && Number.isFinite(Number(report.long)));
}

function FitReports({ reports }) {
  const map = useMap();
  const signature = placedReports(reports).map((report) => `${report.id}:${report.lat}:${report.long}`).join('|');

  useEffect(() => {
    const placed = placedReports(reports);
    if (placed.length === 0) {
      map.setView(fallbackCenter, 12);
      return;
    }
    if (placed.length === 1) {
      map.setView([Number(placed[0].lat), Number(placed[0].long)], 15);
      return;
    }
    map.fitBounds(placed.map((report) => [Number(report.lat), Number(report.long)]), { padding: [24, 24] });
  }, [signature, map, reports]);

  return null;
}

const AdminMap = ({ reports }) => {
  const placed = placedReports(reports);

  return (
    <div style={{ height: '360px', width: '100%', borderRadius: '8px', overflow: 'hidden', border: '1px solid #ddd', marginBottom: '8px' }}>
      <MapContainer center={fallbackCenter} zoom={12} style={{ height: '100%', width: '100%' }}>
        <FitReports reports={reports} />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {placed.map((report) => (
          <Marker key={report.id} position={[Number(report.lat), Number(report.long)]}>
            <Popup>
              <div>
                <strong>#{report.id} {report.category}</strong>
                <div>{report.severity} · {report.status || 'Pending'}</div>
                {report.description && <div>{report.description}</div>}
                {report.photo_url && (
                  <img
                    src={`http://localhost:5000${report.photo_url}`}
                    alt=""
                    style={{ display: 'block', marginTop: 6, maxWidth: 200 }}
                  />
                )}
                <div>
                  {Number(report.lat).toFixed(5)}, {Number(report.long).toFixed(5)}
                </div>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
};

export default AdminMap;
