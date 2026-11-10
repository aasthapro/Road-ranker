import React, { useEffect } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';

// Fix for default Leaflet marker icon issue in React
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';

let DefaultIcon = L.icon({
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
  iconAnchor: [12, 41]
});
L.Marker.prototype.options.icon = DefaultIcon;

// Helper component to center map dynamically when GPS updates
const MapUpdater = ({ center }) => {
  const map = useMap();
  useEffect(() => {
    map.setView(center, map.getZoom());
  }, [center, map]);
  return null;
};

const MapComponent = ({ lat, long, zoom = 16, onLocationSelect, draggable = true }) => {
  const position = [lat, long];

  // Handle marker drag end to update coordinates
  const eventHandlers = {
    dragend(e) {
      const marker = e.target;
      const coord = marker.getLatLng();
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
      
      {/* Standard OpenStreetMap Tiles */}
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />

      {/* Draggable Marker */}
      <Marker 
        position={position} 
        draggable={draggable} 
        eventHandlers={eventHandlers}
      >
        <Popup>
          Drag this pin to the exact spot of the issue!
        </Popup>
      </Marker>
    </MapContainer>
  );
};

export default MapComponent;