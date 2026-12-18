# GitHub Actions CI/CD Setup Guide

## Required GitHub Secrets

Go to: **Repository Settings → Secrets and variables → Actions → New repository secret**

Add these secrets:

### AWS Credentials
- `AWS_ACCESS_KEY_ID` - Your AWS access key
- `AWS_SECRET_ACCESS_KEY` - Your AWS secret key

### Application Secrets
- `MONGO_URI` - MongoDB Atlas connection string
- `JWT_SECRET` - JWT secret key

## How to Get AWS Credentials

1. **Login to AWS Console**
2. **Go to IAM → Users → Create User**
3. **Attach policies:**
   - `AWSElasticBeanstalkFullAccess`
   - `AmazonS3FullAccess`
4. **Create access key** → Copy credentials

## Workflows

### 1. CI Pipeline (`ci.yml`)
- Triggers on: Pull requests, push to `develop`
- Actions: Build, test, Docker image validation
- Purpose: Ensure code quality before merge

### 2. CD Pipeline (`deploy.yml`)
- Triggers on: Push to `main` or `production`
- Actions: Build, package, deploy to AWS EBS
- Purpose: Automated deployment

## Manual Deployment

Trigger manual deployment:
```bash
# Go to Actions tab → Deploy to AWS Elastic Beanstalk → Run workflow
```

## Branch Strategy

- `develop` → CI only (build & test)
- `main` → CI + CD (deploy to staging)
- `production` → CI + CD (deploy to production)

## First Time Setup

1. **Create EBS application:**
```bash
eb init -p docker supply-chain-backend --region ap-south-1
eb create production-env
```

2. **Set environment variables in AWS:**
```bash
eb setenv MONGO_URI="..." JWT_SECRET="..." CORS_ORIGIN="..." FRONTEND_URL="..."
```

3. **Push to GitHub:**
```bash
git add .
git commit -m "Add CI/CD"
git push origin main
```

4. **GitHub Actions will automatically deploy!**

## Monitoring

- View deployments: **Actions tab** in GitHub
- View logs: `eb logs` or AWS Console
- Health check: `https://your-app.elasticbeanstalk.com/api/test`
