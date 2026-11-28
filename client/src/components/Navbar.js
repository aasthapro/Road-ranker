import React from 'react';
import { NavLink } from 'react-router-dom';

const navClass = ({ isActive }) => (isActive ? 'site-nav__link is-active' : 'site-nav__link');

const Navbar = ({ citizen, onLogout }) => {
  const isAdmin = Boolean(citizen && citizen.role === 'admin');

  return (
    <header className="site-header">
      <div className="site-header__inner">
        <div className="brand">
          <span className="brand__mark" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
              <path d="M5 20 L9.2 4.5 h5.6 L19 20" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
              <path d="M12 8.5 v2.4 M12 13.6 v2.6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <div className="brand__copy">
            <h1 className="brand__name">
              <NavLink to={isAdmin ? '/admin' : '/'} end className="brand__link">
                Road Ranker
              </NavLink>
            </h1>
            <p className="brand__tagline">Report and track road problems.</p>
          </div>
        </div>
        <nav className="site-nav" aria-label="Primary">
          {!isAdmin && (
            <NavLink to="/" end className={navClass}>
              Report a problem
            </NavLink>
          )}
          {citizen && !isAdmin && (
            <NavLink to="/my-reports" className={navClass}>
              My Reports
            </NavLink>
          )}
          {isAdmin && (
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
              <NavLink
                to="/login"
                className={({ isActive }) => (
                  isActive ? 'site-nav__link site-nav__link--login is-active' : 'site-nav__link site-nav__link--login'
                )}
              >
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
