"""
This file contains the main code for the Flask application. 
It includes the routes for the main index page and the OpenAI API integration to analyze and generate essays.
"""

### Importing Required Libraries
import os
from dotenv import load_dotenv

from flask import (
    Flask,
    render_template,
    request,
    Response,
    send_from_directory,
)

### Importing Required Files
from essayassist import analyze_essay, generate_essay

### End of Imports ###

load_dotenv('.env')

application = Flask(__name__)

@application.route("/favicon.ico")
def favicon():
    return send_from_directory(
        os.path.join(application.root_path, "static"),
        "favicon.ico",
        mimetype="image/vnd.microsoft.icon",
    )

# page not found error
@application.errorhandler(404)
def page_not_found(e):
    return render_template("404.html"), 404

# === Main routes ===
@application.route("/index")
@application.route("/home")
@application.route("/")
def index():
    return render_template("index.html")

# === Core functionality ===
@application.route("/analyze", methods=["POST"])
def analyze():
    essay_text = request.form["essay"]
    result = analyze_essay(essay_text)
    return Response(result, mimetype="text/event-stream")



if __name__ == "__main__":
    application.run(debug=True, port=5001, host='0.0.0.0')
