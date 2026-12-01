# --- PostgreSQL with pgvector on AWS RDS ---
resource "aws_db_subnet_group" "rds" {
  name       = "omnicontext-db-subnet-group-${var.environment}"
  subnet_ids = aws_subnet.private[*].id

  tags = {
    Name = "omnicontext-db-subnet-group"
  }
}

resource "aws_security_group" "rds" {
  name        = "omnicontext-rds-sg-${var.environment}"
  description = "Controls database traffic from ECS tasks"
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "PostgreSQL from ECS tasks"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.ecs_tasks.id]
  }

  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = {
    Name = "omnicontext-rds-sg"
  }
}

# Parameter group enabling pgvector extension
resource "aws_db_parameter_group" "pg16" {
  name   = "omnicontext-pg16-pgvector-${var.environment}"
  family = "postgres16"

  parameter {
    name  = "shared_preload_libraries"
    value = "vector"
  }

  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
}

resource "random_password" "db_password" {
  length           = 24
  special          = true
  override_special = "!#$%&*()-_=+[]{}<>:?"
}

resource "aws_secretsmanager_secret" "db_credentials" {
  name                    = "omnicontext-db-credentials-${var.environment}"
  recovery_window_in_days = 0
}

resource "aws_secretsmanager_secret_version" "db_credentials" {
  secret_id = aws_secretsmanager_secret.db_credentials.id
  secret_string = jsonencode({
    username = "postgres"
    password = random_password.db_password.result
    database = "knowledge_db"
  })
}

resource "aws_db_instance" "postgres" {
  identifier           = "omnicontext-db-${var.environment}"
  engine               = "postgres"
  engine_version       = "16.4"
  instance_class       = var.db_instance_class
  allocated_storage    = 100
  max_allocated_storage = 1000
  storage_type         = "gp3"
  storage_encrypted    = true

  db_name  = "knowledge_db"
  username = "postgres"
  password = random_password.db_password.result

  db_subnet_group_name   = aws_db_subnet_group.rds.name
  vpc_security_group_ids = [aws_security_group.rds.id]
  parameter_group_name   = aws_db_parameter_group.pg16.name

  multi_az            = true
  skip_final_snapshot = true
  deletion_protection = false

  tags = {
    Name = "omnicontext-postgres-pgvector"
  }
}
