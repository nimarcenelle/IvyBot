document.addEventListener('DOMContentLoaded', function () {
  var hash = window.location.hash;
  if (hash) {
    var tabToShow = document.querySelector('ul.nav a[href="' + hash + '"]');
    if (tabToShow) {
      var tab = new bootstrap.Tab(tabToShow);
      tab.show();
    }
  }

  document.querySelectorAll('.nav-tabs a').forEach(function (tab) {
    tab.addEventListener('click', function (e) {
      e.preventDefault();
      var clickedTab = new bootstrap.Tab(this);
      clickedTab.show();

      var scrollPosition = document.documentElement.scrollTop || document.body.scrollTop;
      window.location.hash = this.hash;
      document.documentElement.scrollTop = scrollPosition;
      document.body.scrollTop = scrollPosition;
    });
  });
});



function showSpinner() {
  document.getElementById('spinner-container').style.display = 'block';
  document.getElementById('overlay').style.display = 'block';
  document.body.style.overflow = 'hidden'; // Disable scrolling
}

function hideSpinner() {
  document.getElementById('spinner-container').style.display = 'none';
  document.getElementById('overlay').style.display = 'none';
  document.body.style.overflow = ''; // Enable scrolling
}

async function postRequest(endpoint, key, essayText) {
  return await fetch(endpoint, {
    method: "POST",
    body: `${key}=${encodeURIComponent(essayText)}`,
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
  });
}

async function handleResponse(response, analyzeBtn, inputElementId, outputElementId) {
  hideSpinner();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let assistantMessage = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done === true) {
        analyzeBtn.disabled = false;

        const requestText = document.getElementById(inputElementId).innerText.trim();

        await fetch('/store', {
          method: 'POST',
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            request_data: requestText,
            response_data: assistantMessage
          }),
        })
          .then(response => response.json())
          .then(data => {
            console.log(data.message);
          });

        break;
      }

      const text = decoder.decode(value);
      assistantMessage += text;
      displayText(assistantMessage, outputElementId);
    }
  } catch (error) {
    analyzeBtn.disabled = false;

    const error_message = error.message.charAt(0).toUpperCase() + error.message.slice(1);

    assistantMessage += `\n\n --- \n\n _**${error_message}**: An error occurred while processing the request. Please try again._`;
    displayText(assistantMessage, elementId);
  }
}

function displayText(text, elementId) {
  const element = document.getElementById(elementId);
  element.innerHTML = text;
  element.innerHTML = window.renderMarkdown(text).trim();

  // Scroll to the bottom of the element
  element.scrollTop = element.scrollHeight;
}

async function analyzeEssay() {
  let essayText = document.getElementById('analysis-input').value.trim();
  let analyzeBtn = document.getElementById('analyze-btn');

  analyzeBtn.disabled = true;
  showSpinner();

  const response = await postRequest('/analyze', 'essay', essayText);
  handleResponse(response, analyzeBtn, 'analysis-input', 'analysis-output');
}

async function generateEssay() {
  let outlineText = document.getElementById('generation-input').value.trim();
  let generateBtn = document.getElementById('generate-btn');

  generateBtn.disabled = true;
  showSpinner();

  const response = await postRequest('/generate', 'outline', outlineText);
  handleResponse(response, generateBtn, 'generation-input', 'generation-output');
}

// Initial setup
hideSpinner(); // Hide spinner on page load

// Reset onboarding function
window.resetOnboarding = function() {
  localStorage.removeItem('blume_onboarding_completed');
  window.location.href = '/onboarding';
};

window.renderMarkdown = function (content) {
  const md = new markdownit();
  return md.render(content);
};
