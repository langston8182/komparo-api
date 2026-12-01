# Infrastructure — komparo-api

| Fichier | Rôle |
|---|---|
| `pipeline.yml` | CodePipeline + CodeBuild : Source GitHub → Deploy Dev (lint + tests unitaires et d'intégration) → approbation manuelle → Deploy Prod (lint + tests unitaires). Copie de GymPulse, renommée. |
| `buildspec-dev.yml`, `buildspec-prod.yml` | Lecture du secret `komparo/secrets` puis `serverless deploy`. |
| `budget.yml` | Alerte budgétaire mensuelle de Komparo, filtrée sur le tag `project=komparo` (50 % et 100 % réels, 100 % prévisionnel). Déployée : stack `komparo-budget` (us-east-1), limite 2 $. |

## Secret Secrets Manager

```bash
aws secretsmanager create-secret --name komparo/secrets --region eu-west-3 --secret-string \
  '{"preprod":{"MONGO_URI":"mongodb+srv://…","DB_NAME":"komparo","CONTACT_EMAIL":"…"},"prod":{"MONGO_URI":"mongodb+srv://…","DB_NAME":"komparo","CONTACT_EMAIL":"…"}}'
```

## Pipeline

1. Créer et approuver une connexion CodeStar GitHub (`aws codestar-connections create-connection --provider-type GitHub --connection-name komparo-api-github`, puis la valider dans la console).
2. Déployer le pipeline :

```bash
aws cloudformation deploy --template-file infra/pipeline.yml --stack-name komparo-api-pipeline \
  --capabilities CAPABILITY_NAMED_IAM --region eu-west-3 --parameter-overrides \
  CodeStarConnectionArn=<ARN> GitHubOwner=<owner> GitHubRepo=komparo-api GitHubBranch=main \
  SecretsManagerSecretName=komparo/secrets SecretsManagerSecretArn=<ARN du secret>
```

Coût : environ 1 $/mois pour le pipeline (V1) et 0,40 $/mois pour le secret. Sans CI, déployer avec `npm run deploy` depuis un poste.

## Budget

```bash
aws cloudformation deploy --template-file infra/budget.yml --stack-name komparo-budget \
  --parameter-overrides NotificationEmail=<email> MonthlyLimitUsd=2 --region us-east-1
```
