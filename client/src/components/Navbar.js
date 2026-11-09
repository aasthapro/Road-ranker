import React from 'react';
import { NavLink } from 'react-router-dom';

const navClass = ({ isActive }) => (isActive ? 'site-nav__link is-active' : 'site-nav__link');

const Navbar = ({ citizen, onLogout }) => {
  return (
    <header className="site-header">
      <div className="site-header__inner">
        <div className="brand">
          <h1 className="brand__name">
            <NavLink to="/" end className="brand__link">
              Road Ranker
            </NavLink>
          </h1>
          <p className="brand__tagline">Report and track road problems.</p>
        </div>
        <nav className="site-nav" aria-label="Primary">
          <NavLink to="/" end className={navClass}>
            Citizen Portal (Submit Report)
          </NavLink>
          {citizen && (
            <NavLink to="/my-reports" className={navClass}>
              My Reports
            </NavLink>
          )}
          {citizen && citizen.role === 'admin' && (
            <NavLink to="/admin" className={navClass}>
              Admin Dashboard
            </NavLink>
          )}
          {citizen ? (
            <span className="site-nav__session">
              <span className="site-nav__user">{citizen.full_name}</span>
              <button type="button" className="site-nav__button" onClick={onLogout}>
                Log out
              </button>
            </span>
          ) : (
            <span className="site-nav__session">
              <NavLink to="/register" className={navClass}>
                Register
              </NavLink>
              <NavLink to="/login" className={navClass}>
                Login
              </NavLink>
            </span>
          )}
        </nav>
      </div>
    </header>
  );
};

export default Navbar;
