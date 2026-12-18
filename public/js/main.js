jQuery(function ($) {
  'use strict';

  var nav = $('#navbar-main');
  var tabItems = $('.cd-tabs-navigation');
  var tabContent = $('.cd-tabs-content');

  function frameOf(id) {
    return tabContent.find('li[data-content="' + id + '"]').children('iframe');
  }

  function reloadFrame(frame) {
    var src = frame.attr('src') || frame.data('src');
    if (src) {
      frame.attr('src', src);
    }
  }

  function selectTab(link) {
    var id = link.data('content');
    var content = tabContent.find('li[data-content="' + id + '"]');
    var frame = content.children('iframe');

    // Lazy load: non-default tabs load the first time they are opened.
    if (!frame.attr('src')) {
      frame.attr('src', frame.data('src'));
    }

    tabItems.find('a.selected').removeClass('selected');
    link.addClass('selected');
    content.addClass('selected').siblings('li').removeClass('selected');

    // Collapse the hamburger menu after choosing a tab on small screens.
    $('#navCollapse.in').collapse('hide');
  }

  tabItems.on('click', 'a[data-content]', function (event) {
    event.preventDefault();
    var link = $(this);
    if (!link.hasClass('selected')) {
      selectTab(link);
    }
  });

  // Double click on a tab reloads it.
  tabItems.on('dblclick', 'a[data-content]', function (event) {
    event.preventDefault();
    reloadFrame(frameOf($(this).data('content')));
  });

  $('#reload').on('click', function (event) {
    event.preventDefault();
    reloadFrame(tabContent.find('li.selected').children('iframe'));
  });

  $('#settings').on('click', function (event) {
    event.preventDefault();
    $('#modalSettings').modal('show');
  });

  $('#commits').on('click', function (event) {
    event.preventDefault();
    var commitModal = $('#modalCommits');
    $.getJSON('commits').always(function (json) {
      var list = $('<ul>');
      $.each($.isArray(json) ? json : [], function (key, item) {
        $('<li>')
          .append($('<strong>').text(item.date), ' - ', document.createTextNode(item.title),
            ' by ', $('<strong>').text(item.author))
          .appendTo(list);
      });
      if (!list.children().length) {
        list.append($('<li>').text('Could not load the changelog.'));
      }
      commitModal.find('.modal-body').empty().append(list);
      commitModal.modal('show');
    });
  });

  $('input[type=number][name=port]').tooltip({
    placement: 'right',
    trigger: 'focus'
  });

  $('#submit').on('click', function () {
    $('#form').submit();
  });

  // Make the iframes fill the window below the navigation bar.
  function resizeIframe() {
    var newSize = $(window).height() - nav.outerHeight();
    $('iframe').css({ height: newSize + 'px' });
  }

  $(window).on('resize', resizeIframe);
  $('#navCollapse').on('shown.bs.collapse hidden.bs.collapse', resizeIframe);
  if (window.ResizeObserver) {
    new ResizeObserver(resizeIframe).observe(nav[0]);
  }
  resizeIframe();
});
