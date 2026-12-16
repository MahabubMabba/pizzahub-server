# PizzaHub — Server

The backend API for PizzaHub, a full-stack Pizza Ordering Platform. Built with Node.js, Express.js, and MongoDB to handle authentication integration, product management, customer orders, vendor operations, admin management, and payment verification.

## Project Overview

PizzaHub Server provides RESTful APIs for the PizzaHub client application.

It handles backend business logic, database operations, user authorization, product approval, order processing, image uploads, and Stripe Premium payment verification.

## Features

- RESTful API architecture.
- Express.js backend.
- MongoDB database integration.
- Better Auth authentication integration.
- Google Authentication support.
- Role-based authorization.
- Customer, Vendor, and Admin permissions.
- Pizza product CRUD operations.
- Product approval and rejection system.
- Customer order management.
- Vendor incoming order management.
- Admin management APIs.
- Stripe one-time Premium payment.
- Backend payment verification without webhooks.
- ImgBB image upload integration.
- Secure environment variable management.
- MongoDB connection reuse.

## User Roles

### Customer
- Access personal information.
- Place pizza orders.
- View order history.
- Manage eligible order cancellations.

### Vendor
- Manage personal products.
- Submit products for approval.
- Manage incoming orders.
- Access Premium membership features.

### Admin
- Manage users and vendors.
- Review and approve products.
- Manage all products.
- Monitor customer orders.
- View payment records.

## Technologies Used

- Node.js
- Express.js
- MongoDB
- Better Auth
- Stripe
- ImgBB API
- CORS
- dotenv


## Installation

Clone the repository:

```bash
git clone YOUR_SERVER_REPOSITORY_URL
```

Navigate to the project directory:

```bash
cd pizzahub-server
```

Install dependencies:

```bash
npm install
```

Configure the environment variables in `.env`.

Start the development server:

```bash
npm run dev
```

The local server runs on:

```text
http://localhost:8000
```

## API Responsibilities

The server handles:

- Authentication and user management.
- Pizza product management.
- Product approval workflow.
- Customer order processing.
- Vendor order management.
- Admin operations.
- Stripe Checkout and payment verification.
- ImgBB image uploads.
- Dashboard statistics.

## Payment Integration

Stripe is used for Vendor Premium membership.

- One-time payment.
- No subscription.
- Backend payment verification.
- No Stripe webhooks.
- Premium activation only after successful payment verification.

Customer pizza orders do not use real Stripe payments.

## Database

MongoDB is used to store application data, including:

- Users
- Products
- Orders
- Payments

## Deployment

The backend is designed to work with the PizzaHub Next.js client application.

Configure all production environment variables and deploy the Express backend using a compatible hosting platform.

## Author

**Mahabub Hasan**

GitHub: MahabubMabba
